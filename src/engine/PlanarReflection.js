// Native WebGPU 2-pass linear-HDR planar reflection about y = 0:
// Pass 1: half-res rgba16float render pass cleared to (0,0,0,0) with Lengyel Reversed-Z oblique near plane.
// Pass 2: shared compute mipmap pyramid (encoded in the frame's shared mipgen compute pass).
import { mat4 } from '@gelatin/engine/core';
import { extractFrustumPlanesRZ } from './frustum.js';

// WebGPU Y-down clip [-1,1] -> UV [0,1] (column-major)
const CLIP_TO_UV_WEBGPU = new Float32Array([
  0.5, 0, 0, 0,
  0, -0.5, 0, 0,
  0, 0, 1, 0,
  0.5, 0.5, 0, 1,
]);

/** Exact Lengyel (2005) oblique near-plane matrix for Reversed-Z ([1, 0] depth, keeping dot(n,P)+d >= 0). */
export function applyObliqueNearReversedZ(proj, view, planeWorld, out = new Float32Array(16), inverse = new Float32Array(16)) {
  out.set(proj);
  const [nx, ny, nz, nd] = planeWorld;
  const nLen = Math.hypot(nx, ny, nz);
  if (!(nLen > 1e-6)) return out;
  const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen, d = nd / nLen;
  const cx = view[0] * ux + view[4] * uy + view[8] * uz;
  const cy = view[1] * ux + view[5] * uy + view[9] * uz;
  const cz = view[2] * ux + view[6] * uy + view[10] * uz;
  const cw = d - (cx * view[12] + cy * view[13] + cz * view[14]);

  const invP = mat4.invert(out, inverse);
  const asNear = cw <= 0;
  const qx = cx < 0 ? -1 : 1;
  const qy = cy < 0 ? -1 : 1;
  const qz = asNear ? (out[10] > 1e-9 ? 0 : 1e-4) : 1;
  const vx = invP[0] * qx + invP[4] * qy + invP[8] * qz + invP[12];
  const vy = invP[1] * qx + invP[5] * qy + invP[9] * qz + invP[13];
  const vz = invP[2] * qx + invP[6] * qy + invP[10] * qz + invP[14];
  const vw = invP[3] * qx + invP[7] * qy + invP[11] * qz + invP[15];
  if (Math.abs(vw) < 1e-9) return out;
  const qvx = vx / vw, qvy = vy / vw, qvz = vz / vw;
  const denom = cx * qvx + cy * qvy + cz * qvz + cw;
  if (!(denom > 1e-6)) return out;
  const p3q = out[3] * qvx + out[7] * qvy + out[11] * qvz + out[15];
  const s = p3q / denom;
  if (asNear) {
    out[2] = out[3] - s * cx;
    out[6] = out[7] - s * cy;
    out[10] = out[11] - s * cz;
    out[14] = out[15] - s * cw;
  } else {
    out[2] = s * cx;
    out[6] = s * cy;
    out[10] = s * cz;
    out[14] = s * cw;
  }
  return out;
}

export class PlanarReflection {
  constructor(device, mipgen, scale = 0.5) {
    this.device = device;
    this.mipgen = mipgen;
    this.scale = scale;
    this.width = 0;
    this.height = 0;
    this.mipCount = 1;
    this.colorTex = null;
    this.depthTex = null;
    this.colorView = null;
    this.mip0View = null;
    this.depthView = null;
    this._mipPlan = [];
    this._needsMips = false;

    // 1x1 transparent black fallback when reflections are off or camera is submerged
    this.emptyTex = device.createTexture({
      size: [1, 1, 1], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: this.emptyTex }, new Uint16Array(4), { bytesPerRow: 8, rowsPerImage: 1 }, [1, 1, 1]);
    this.emptyView = this.emptyTex.createView();

    this.textureMatrix = new Float32Array(16);
    this.reflViewProj = new Float32Array(16);
    this.reflView = new Float32Array(16);
    this.reflEye = new Float32Array(3);
    this._proj = new Float32Array(16);
    this._oblique = new Float32Array(16);
    this._inverse = new Float32Array(16);
    this._plane = [0, 1, 0, 0];
    this._mirroredEye = [0, 0, 0];
    this._mirroredTarget = [0, 0, 0];
    this._mirroredUp = [0, -1, 0];
    this._vp = new Float32Array(16);

    // Uniform buffer holding reflected camera matrices for terrain/rocks/floaters reflection pass (144 B)
    this.camBuf = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._camF32 = new Float32Array(36);
    this._planes = new Float32Array(24);
    this.active = false;
    this.activeView = this.emptyView;
    this.version = 0;
  }

  _releaseTargets() {
    this.colorTex?.destroy();
    this.depthTex?.destroy();
    this.colorTex = this.depthTex = null;
    this.colorView = this.mip0View = this.depthView = null;
    this.activeView = this.emptyView;
    this._mipPlan = [];
    this._needsMips = this.active = false;
  }

  setSize(w, h) {
    const rw = Math.max(1, Math.floor(w * this.scale));
    const rh = Math.max(1, Math.floor(h * this.scale));
    if (rw === this.width && rh === this.height && this.colorTex) return;
    this._releaseTargets();
    this.width = rw;
    this.height = rh;
    this.mipCount = Math.min(7, Math.floor(Math.log2(Math.max(rw, rh))) + 1);
    this.colorTex = this.device.createTexture({
      size: [rw, rh, 1],
      mipLevelCount: this.mipCount,
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      label: 'uw-planar-refl',
    });
    this.depthTex = this.device.createTexture({
      size: [rw, rh, 1],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      label: 'uw-planar-refl-depth',
    });
    this.colorView = this.colorTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: this.mipCount });
    this.mip0View = this.colorTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    this.depthView = this.depthTex.createView();
    this._mipPlan = this.mipgen.prepareNpot2D(this.colorTex, rw, rh, this.mipCount, 'rgba16float');
    this.version++;
  }

  /** Skip the reflection and its mips when the reflected view contains only sky. */
  encodeRender(encoder, camState, enabled, drawCallback, visible = null, timer = null) {
    if (!enabled || !this.colorTex || camState.eye[1] <= 0.02) {
      this.active = false;
      this.activeView = this.emptyView;
      this._needsMips = false;
      return false;
    }
    const eye = camState.eye;
    const target = camState.target;
    const up = camState.up;

    // Mirror eye, target, and camera up about y = 0
    const rEye = this._mirroredEye, rTarget = this._mirroredTarget;
    rEye[0] = eye[0]; rEye[1] = -eye[1]; rEye[2] = eye[2];
    rTarget[0] = target[0]; rTarget[1] = -target[1]; rTarget[2] = target[2];
    // lookAt orthogonalises the supplied up vector. Reflect it directly
    // and avoid constructing a second camera basis and five transient arrays.
    const rUp = this._mirroredUp;
    rUp[0] = up ? up[0] : 0;
    rUp[1] = up ? -up[1] : -1;
    rUp[2] = up ? up[2] : 0;

    mat4.lookAt(rEye, rTarget, rUp, this.reflView);
    const aspect = camState.aspect ?? (this.width / Math.max(1, this.height));
    const fovY = camState.fovY ?? (50 * Math.PI) / 180;
    const near = camState.near ?? 0.5;
    const far = camState.far ?? 80000;
    mat4.perspectiveReversedZ(fovY, aspect, near, far, this._proj);

    // Un-oblique UV projection matrix for OceanSurface lookup
    mat4.multiply(this._proj, this.reflView, this._vp);

    // Cull entire reflection pass + 6 mip dispatches when no above-water geometry lies inside reflected frustum!
    if (visible) {
      extractFrustumPlanesRZ(this._vp, this._planes);
      if (!visible(this._planes)) {
        this.active = false;
        this.activeView = this.emptyView;
        this._needsMips = false;
        return false;
      }
    }

    mat4.multiply(CLIP_TO_UV_WEBGPU, this._vp, this.textureMatrix);

    // Lengyel Reversed-Z oblique near plane at y = 0 (keep y >= 0)
    const obProj = applyObliqueNearReversedZ(this._proj, this.reflView, this._plane, this._oblique, this._inverse);
    mat4.multiply(obProj, this.reflView, this.reflViewProj);
    this.reflEye.set(rEye);

    const cf = this._camF32;
    cf.set(this.reflViewProj, 0);
    cf.set(this.reflView, 16);
    cf[32] = rEye[0]; cf[33] = rEye[1]; cf[34] = rEye[2]; cf[35] = 1;
    this.device.queue.writeBuffer(this.camBuf, 0, cf);

    const pass = encoder.beginRenderPass({
      timestampWrites: timer?.writes('reflection'),
      colorAttachments: [{
        view: this.mip0View,
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 0.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    // A grazing view can leave the ordinary projection in place. Only
    // discard submerged triangles on the CPU when the plane is installed.
    const seaClip = obProj[2] !== this._proj[2] || obProj[6] !== this._proj[6] ||
      obProj[10] !== this._proj[10] || obProj[14] !== this._proj[14];
    drawCallback(pass, this.camBuf, this._vp, seaClip);
    pass.end();

    this.active = true;
    this.activeView = this.colorView;
    this._needsMips = true;
    return true;
  }

  encodeMips(computePass) {
    if (!this._needsMips) return;
    this._needsMips = false;
    this.mipgen.encode(computePass, this._mipPlan);
  }

  dispose() {
    this._releaseTargets();
    this.emptyTex.destroy();
    this.camBuf.destroy();
  }
}

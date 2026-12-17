// Native WebGPU static sun shadow map (terrain + rocks, rebuilt ONLY when sun moves -> 0 passes steady state)
// and dynamic tight-fit ortho floater shadow map (rendered ONLY when floating bodies exist).
import { mat4 } from '@gelatin/engine/core';

export class ShadowMaps {
  constructor(device, sunSize = 4096, floatSize = 1024) {
    this.device = device;
    const maxDim = device.limits?.maxTextureDimension2D ?? 4096;
    this.sunSize = Math.min(sunSize, maxDim);
    this.floatSize = Math.min(floatSize, maxDim);

    const USAGE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    this.sunTex = device.createTexture({ size: [this.sunSize, this.sunSize, 1], format: 'depth32float', usage: USAGE, label: 'uw-sun-shadow' });
    this.floatTex = device.createTexture({ size: [this.floatSize, this.floatSize, 1], format: 'depth32float', usage: USAGE, label: 'uw-float-shadow' });
    this.sunDepthView = this.sunTex.createView();
    this.floatDepthView = this.floatTex.createView();

    this.sunMatrix = new Float32Array(16);
    this.floatMatrix = new Float32Array(16);
    this.sunBias = 0.05 / (5000 - 10);
    this.floatBias = 0;

    this._view = new Float32Array(16);
    this._proj = new Float32Array(16);
    this.sunCamBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.floatCamBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._floatCleared = false;
    this._eye = [0, 0, 0];
    this._target = [0, 0, 0];
    this._up = [0, 1, 0];
  }

  /** Re-render static sun shadow map (terrain + rocks) when sun direction changes. */
  encodeSunShadow(encoder, sunDir, drawStaticShadow, timer = null, inland = false) {
    const eye = [sunDir[0] * 2000, sunDir[1] * 2000, sunDir[2] * 2000];
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    mat4.lookAt(eye, [0, 0, 0], up, this._view);
    // Use the same allocation for both landscapes. The much narrower gorge
    // can resolve the shadow contact of the individual stream rocks.
    const span = inland ? 220 : 560;
    mat4.ortho01(-span, span, -span, span, 10, 5000, this._proj);
    mat4.multiply(this._proj, this._view, this.sunMatrix);
    this.device.queue.writeBuffer(this.sunCamBuf, 0, this.sunMatrix);

    const pass = encoder.beginRenderPass({
      timestampWrites: timer?.writes('sunShadow'),
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.sunDepthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    drawStaticShadow(pass, this.sunCamBuf);
    pass.end();
  }

  /** Update tight-fit dynamic floater shadow map ONLY when floaters exist & sun is up. */
  encodeFloaterShadow(encoder, bodies, sunDir, drawFloatersShadow, timer = null) {
    if (!this._floatCleared && (!bodies.length || sunDir[1] <= 0.01)) {
      this._floatCleared = true;
      this.floatBias = 0;
      const pass = encoder.beginRenderPass({
        timestampWrites: timer?.writes('floaterShadow'),
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.floatDepthView,
          depthClearValue: 1.0,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      pass.end();
      return false;
    }
    if (!bodies.length || sunDir[1] <= 0.01) {
      this.floatBias = 0;
      return false;
    }
    let cx = 0, cy = 0, cz = 0;
    for (const b of bodies) { cx += b.pos[0]; cy += b.pos[1]; cz += b.pos[2]; }
    cx /= bodies.length; cy /= bodies.length; cz /= bodies.length;
    let r = 1;
    for (const b of bodies) {
      const d = Math.hypot(b.pos[0] - cx, b.pos[1] - cy, b.pos[2] - cz) + b.radius;
      if (d > r) r = d;
    }
    const near = 1, far = r + 3000;
    const eye = this._eye, target = this._target, up = this._up;
    target[0] = cx; target[1] = cy; target[2] = cz;
    for (let i = 0; i < 3; i++) eye[i] = target[i] + sunDir[i] * (r + 20);
    up[2] = Math.abs(sunDir[1]) > 0.99 ? 1 : 0;
    up[1] = 1 - up[2];
    mat4.lookAt(eye, target, up, this._view);
    mat4.ortho01(-r, r, -r, r, near, far, this._proj);
    mat4.multiply(this._proj, this._view, this.floatMatrix);
    this.floatBias = 0.03 / (far - near);
    this.device.queue.writeBuffer(this.floatCamBuf, 0, this.floatMatrix);
    this._floatCleared = true;

    const pass = encoder.beginRenderPass({
      timestampWrites: timer?.writes('floaterShadow'),
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.floatDepthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    drawFloatersShadow(pass, this.floatCamBuf);
    pass.end();
    return true;
  }

  dispose() {
    this.sunTex.destroy();
    this.floatTex.destroy();
    this.sunCamBuf.destroy();
    this.floatCamBuf.destroy();
  }
}

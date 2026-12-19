// The desktop process owns a single Dawn device. Descriptors go straight to
// the native bindings, which unwrap __gpu even inside nested arrays/objects.
const GPUBufferUsage = Object.freeze({
  MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
  UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
});
const GPUTextureUsage = Object.freeze({
  COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
});
const GPUShaderStage = Object.freeze({ VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 });
const GPUMapMode = Object.freeze({ READ: 1, WRITE: 2 });
const GPUColorWrite = Object.freeze({ RED: 1, GREEN: 2, BLUE: 4, ALPHA: 8, ALL: 15 });

class GPUError extends Error {
  constructor(message) { super(message); this.name = new.target.name; }
}
class GPUValidationError extends GPUError {}
class GPUOutOfMemoryError extends GPUError {}
class GPUInternalError extends GPUError {}
class GPUPipelineError extends GPUError {
  constructor(message, options = {}) { super(message); this.reason = options.reason ?? 'validation'; }
}
class GPUUncapturedErrorEvent extends Event {
  constructor(type, options) {
    super(type, { cancelable: true });
    this.error = options.error;
  }
}
class GPUDeviceLostInfo {
  constructor(reason, message) { this.reason = reason; this.message = message; }
}

function dimensions(size) {
  return [size.width ?? size[0], size.height ?? size[1] ?? 1, size.depthOrArrayLayers ?? size[2] ?? 1];
}

function checkRange(offset, size, start, end) {
  if (!Number.isSafeInteger(offset) || offset < start || offset % 8 ||
      !Number.isSafeInteger(size) || size < 0 || size % 4 || size > end - offset) {
    throw new DOMException('Invalid WebGPU buffer mapping range', 'OperationError');
  }
}

export function installGpu(addon, host) {
  const info = addon.init(host.width, host.height, host.headless, host.backend, host.hidden);
  const surfaceFormat = 'bgra8unorm';
  const features = new Set(info.features);
  const limits = info.limits;

  class GPUObject {
    constructor(raw, desc) {
      this.__gpu = raw;
      this.label = desc?.label ?? '';
    }
  }
  class GPUBindGroup extends GPUObject {}
  class GPUBindGroupLayout extends GPUObject {}
  class GPUPipelineLayout extends GPUObject {}
  class GPUSampler extends GPUObject {}
  class GPUShaderModule extends GPUObject {}
  class GPUTextureView extends GPUObject {}
  class GPUCommandBuffer extends GPUObject {}
  class GPURenderBundle extends GPUObject {}
  class GPUComputePassEncoder extends GPUObject {}
  class GPURenderPassEncoder extends GPUObject {}
  class GPURenderBundleEncoder extends GPUObject {
    finish(desc) { return new GPURenderBundle(addon.finish(this, desc), desc); }
  }
  class GPUCommandEncoder extends GPUObject {
    beginComputePass(desc) { return new GPUComputePassEncoder(addon.beginComputePass(this, desc), desc); }
    beginRenderPass(desc) { return new GPURenderPassEncoder(addon.beginRenderPass(this, desc), desc); }
    finish(desc) { return new GPUCommandBuffer(addon.finish(this, desc), desc); }
  }
  class GPUPipeline extends GPUObject {
    getBindGroupLayout(index) { return new GPUBindGroupLayout(addon.getBindGroupLayout(this, index)); }
  }
  class GPUComputePipeline extends GPUPipeline {}
  class GPURenderPipeline extends GPUPipeline {}

  class GPUQuerySet extends GPUObject {
    constructor(raw, desc) {
      super(raw, desc);
      this.type = desc.type;
      this.count = desc.count;
    }
    destroy() { addon.destroy(this); }
  }

  class GPUTexture extends GPUObject {
    constructor(raw, desc) {
      super(raw, desc);
      [this.width, this.height, this.depthOrArrayLayers] = dimensions(desc.size);
      this.dimension = desc.dimension ?? '2d';
      this.mipLevelCount = desc.mipLevelCount ?? 1;
      this.sampleCount = desc.sampleCount ?? 1;
      this.format = desc.format;
      this.usage = desc.usage;
    }
    createView(desc) { return new GPUTextureView(addon.createView(this, desc), desc); }
    destroy() { addon.destroy(this); }
  }

  class GPUBuffer extends GPUObject {
    constructor(raw, desc) {
      super(raw, desc);
      this.size = desc.size;
      this.usage = desc.usage;
      this.mapState = desc.mappedAtCreation ? 'mapped' : 'unmapped';
      this._mapping = desc.mappedAtCreation ? { start: 0, end: this.size, write: true, ranges: [] } : null;
      this._destroyed = false;
    }
    async mapAsync(mode, offset = 0, size = this.size - offset) {
      if (this._destroyed || this._mapping || (mode !== GPUMapMode.READ && mode !== GPUMapMode.WRITE))
        throw new DOMException('Buffer cannot be mapped', 'OperationError');
      checkRange(offset, size, 0, this.size);
      const mapping = { start: offset, end: offset + size, write: mode === GPUMapMode.WRITE, ranges: [] };
      this._mapping = mapping;
      this.mapState = 'pending';
      try {
        await addon.mapAsync(this, mode, offset, size);
        if (this._mapping !== mapping) throw new DOMException('Mapping cancelled', 'AbortError');
        this.mapState = 'mapped';
      } catch (error) {
        if (this._mapping === mapping) {
          this._mapping = null;
          this.mapState = 'unmapped';
        }
        throw error;
      }
    }
    getMappedRange(offset = 0, size = this.size - offset) {
      if (this.mapState !== 'mapped') throw new DOMException('Buffer is not mapped', 'OperationError');
      const mapping = this._mapping;
      checkRange(offset, size, mapping.start, mapping.end);
      for (const range of mapping.ranges) {
        if (offset < range.offset + range.size && range.offset < offset + size)
          throw new DOMException('Overlapping mapped ranges', 'OperationError');
      }
      const data = addon.getMappedRange(this, offset, size, mapping.write);
      mapping.ranges.push({ offset, size, data });
      return data;
    }
    unmap() {
      const mapping = this._mapping;
      if (!mapping) return;
      // The addon returns JS-owned copies. Upload writes before detaching
      // them, and never copy CPU edits back into a read-only staging buffer.
      addon.unmap(this, mapping.write ? mapping.ranges : []);
      this._mapping = null;
      this.mapState = 'unmapped';
      for (const { data } of mapping.ranges) {
        if (!data.detached) data.transfer(0);
      }
    }
    destroy() {
      if (this._destroyed) return;
      this.unmap();
      addon.destroy(this);
      this._destroyed = true;
    }
  }

  class GPUQueue extends GPUObject {
    submit(commands) { addon.submit(this, commands); }
    onSubmittedWorkDone() { return addon.onSubmittedWorkDone(this); }
    writeBuffer(buffer, offset, data, dataOffset, size) {
      addon.writeBuffer(this, buffer, offset, data, dataOffset, size);
    }
    writeTexture(destination, data, layout, size) {
      addon.writeTexture(this, destination, data, layout, size);
    }
  }

  class GPUDevice extends EventTarget {
    constructor() {
      super();
      this.__gpu = info.device;
      this.label = '';
      this.features = features;
      this.limits = limits;
      this.adapterInfo = info.info;
      this.queue = new GPUQueue(info.queue);
      this._scopes = [];
      this.lost = new Promise(resolve => { this._lost = resolve; });
    }
    pushErrorScope(filter) {
      addon.pushErrorScope(this, filter);
      this._scopes.push(filter);
    }
    async popErrorScope() {
      if (!this._scopes.length) throw new DOMException('No GPU error scope', 'OperationError');
      const filter = this._scopes.pop();
      const message = await addon.popErrorScope(this);
      if (message == null) return null;
      if (filter === 'out-of-memory') return new GPUOutOfMemoryError(message);
      if (filter === 'internal') return new GPUInternalError(message);
      return new GPUValidationError(message);
    }
    async _pipeline(method, desc) {
      // Dawn creates the pipeline synchronously. Pair the validation scope
      // before yielding, even when Gelatin compiles several pipelines at once.
      this.pushErrorScope('validation');
      let pipeline, problem;
      try { pipeline = this[method](desc); }
      finally { problem = await this.popErrorScope(); }
      if (problem) throw new GPUPipelineError(problem.message);
      return pipeline;
    }
    createRenderPipelineAsync(desc) { return this._pipeline('createRenderPipeline', desc); }
    createComputePipelineAsync(desc) { return this._pipeline('createComputePipeline', desc); }
    destroy() {
      if (!this._lost) return;
      addon.destroyDevice?.(this);
      this._lost(new GPUDeviceLostInfo('destroyed', 'Device destroyed'));
      this._lost = null;
    }
  }

  // Install ordinary writable methods. Gelatin's VRAM ledger wraps the
  // device's factories and resource destroy calls on individual instances.
  for (const [method, Resource] of Object.entries({
    createBindGroup: GPUBindGroup, createBindGroupLayout: GPUBindGroupLayout,
    createPipelineLayout: GPUPipelineLayout, createRenderPipeline: GPURenderPipeline,
    createComputePipeline: GPUComputePipeline, createShaderModule: GPUShaderModule,
    createCommandEncoder: GPUCommandEncoder, createRenderBundleEncoder: GPURenderBundleEncoder,
    createTexture: GPUTexture, createSampler: GPUSampler, createBuffer: GPUBuffer,
    createQuerySet: GPUQuerySet,
  })) {
    Object.defineProperty(GPUDevice.prototype, method, {
      configurable: true, writable: true,
      value(desc) { return new Resource(addon[method](this, desc), desc); },
    });
  }

  function forward(Type, methods) {
    for (const name of methods) {
      const call = addon[name];
      Object.defineProperty(Type.prototype, name, {
        configurable: true, writable: true,
        value(...args) { return call(this, ...args); },
      });
    }
  }
  const markers = ['pushDebugGroup', 'popDebugGroup', 'insertDebugMarker'];
  const pass = [...markers, 'setPipeline', 'setBindGroup'];
  const draw = [...pass, 'setIndexBuffer', 'setVertexBuffer', 'draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect'];
  forward(GPUCommandEncoder, [...markers, 'copyBufferToBuffer', 'copyBufferToTexture', 'copyTextureToBuffer',
    'copyTextureToTexture', 'clearBuffer', 'resolveQuerySet', 'writeTimestamp']);
  forward(GPUComputePassEncoder, [...pass, 'dispatchWorkgroups', 'dispatchWorkgroupsIndirect', 'writeTimestamp', 'end']);
  forward(GPURenderBundleEncoder, draw);
  forward(GPURenderPassEncoder, [...draw, 'setViewport', 'setScissorRect', 'setBlendConstant', 'setStencilReference',
    'beginOcclusionQuery', 'endOcclusionQuery', 'executeBundles', 'writeTimestamp', 'end']);
  if (addon.getCompilationInfo) forward(GPUShaderModule, ['getCompilationInfo']);

  const device = new GPUDevice();
  class GPUAdapter {
    constructor() {
      this.info = info.info;
      this.features = features;
      this.limits = limits;
      this.isFallbackAdapter = Boolean(info.info?.isFallbackAdapter);
    }
    async requestAdapterInfo() { return this.info; }
    async requestDevice(desc = {}) {
      for (const name of desc.requiredFeatures ?? []) {
        if (!features.has(name)) throw new TypeError('Unsupported native GPU feature: ' + name);
      }
      for (const [key, value] of Object.entries(desc.requiredLimits ?? {})) {
        if (value === undefined) continue;
        if (!(key in limits) || (key.startsWith('min') ? value < limits[key] : value > limits[key]))
          throw new DOMException('Native GPU limit unavailable: ' + key, 'OperationError');
      }
      device.label = desc.label ?? '';
      return device;
    }
  }
  const adapter = new GPUAdapter();
  class GPU {
    async requestAdapter() { return adapter; }
    getPreferredCanvasFormat() { return surfaceFormat; }
  }

  class GPUCanvasContext {
    constructor() {
      this.device = device;
      this.adapter = adapter;
      this.backend = info.backend;
      this.canvas = null;
      this._config = null;
      this._current = null;
    }
    configure(config) {
      if (config.device !== device || config.format !== surfaceFormat)
        throw new TypeError('Native presentation requires the Dawn device and ' + surfaceFormat);
      this._config = { ...config, usage: config.usage ?? GPUTextureUsage.RENDER_ATTACHMENT };
      this._resize(true);
    }
    getConfiguration() { return this._config && { ...this._config }; }
    unconfigure() {
      this._config = null;
      this._current = null;
      addon.unconfigure?.();
    }
    _resize(force) {
      const canvas = this.canvas ?? globalThis.window?.waterHost?.canvas;
      const width = canvas?.width || host.width, height = canvas?.height || host.height;
      if (force || width !== this._width || height !== this._height) {
        this._current = null;
        addon.configure(width, height, this._config.usage);
        this._width = width;
        this._height = height;
      }
    }
    getCurrentTexture() {
      if (!this._config) throw new DOMException('Native canvas is not configured', 'InvalidStateError');
      this._resize(false);
      return this._current ??= new GPUTexture(addon.acquire(), {
        size: [this._width, this._height], format: surfaceFormat, usage: this._config.usage,
      });
    }
    present() {
      if (!this._current) return;
      try { addon.present(); }
      finally { this._current = null; }
    }
    reportError(message) {
      const error = message instanceof GPUError ? message : new GPUValidationError(String(message));
      const event = new GPUUncapturedErrorEvent('uncapturederror', { error });
      device.onuncapturederror?.(event);
      device.dispatchEvent(event);
    }
    reportLost(message) {
      device._lost?.(new GPUDeviceLostInfo('unknown', String(message)));
      device._lost = null;
    }
  }

  Object.assign(globalThis, {
    GPUBufferUsage, GPUTextureUsage, GPUShaderStage, GPUMapMode, GPUColorWrite,
    GPU, GPUAdapter, GPUDevice, GPUQueue, GPUBuffer, GPUTexture, GPUTextureView, GPUSampler, GPUQuerySet,
    GPUShaderModule, GPUBindGroupLayout, GPUBindGroup, GPUPipelineLayout, GPUComputePipeline, GPURenderPipeline,
    GPUCommandEncoder, GPUCommandBuffer, GPUComputePassEncoder, GPURenderPassEncoder, GPURenderBundleEncoder,
    GPURenderBundle, GPUCanvasContext, GPUError, GPUValidationError, GPUOutOfMemoryError, GPUInternalError,
    GPUUncapturedErrorEvent, GPUDeviceLostInfo, GPUPipelineError,
  });
  // Node 22 provides a getter-only navigator. Install just the GPU endpoint.
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  Object.defineProperty(globalThis.navigator, 'gpu', { value: new GPU(), configurable: true, enumerable: true });
  return new GPUCanvasContext();
}

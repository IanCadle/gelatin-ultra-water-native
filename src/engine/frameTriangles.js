// Submitted main-camera geometry, after CPU culling and before rasterization.
// Only the demo's opaque and transparent scene callbacks use this encoder.
// Sky, fullscreen work, mirrors, caustics and shadow passes use their own.
// Reuse one forwarding object across callbacks, with no GPU reads or proxies.
export class FrameTriangles {
  constructor() {
    this.begin();
  }

  begin() {
    this.total = 0;
    this.pass = null;
    this.stripPipeline = null;
    this.strip = false;
  }

  count(pass, stripPipeline = null) {
    this.pass = pass;
    this.stripPipeline = stripPipeline;
    this.strip = false;
    return this;
  }

  setPipeline(pipeline) {
    this.pass.setPipeline(pipeline);
    this.strip = pipeline === this.stripPipeline;
  }

  // Forward the original argument list and native receiver, including the
  // two different dynamic-offset overloads of setBindGroup.
  setBindGroup() { this.pass.setBindGroup.apply(this.pass, arguments); }
  setVertexBuffer() { this.pass.setVertexBuffer.apply(this.pass, arguments); }
  setIndexBuffer() { this.pass.setIndexBuffer.apply(this.pass, arguments); }

  draw(vertices, instances) {
    this.pass.draw.apply(this.pass, arguments);
    this.add(vertices, instances);
  }

  drawIndexed(indices, instances) {
    this.pass.drawIndexed.apply(this.pass, arguments);
    this.add(indices, instances);
  }

  add(count, instances = 1) {
    if (this.total !== null) {
      this.total += (this.strip ? Math.max(0, count - 2) : Math.floor(count / 3)) * instances;
    }
  }

  // No main-camera indirect draws or bundles today. Should one appear,
  // render normally and mark that frame's count unavailable.
  drawIndirect() {
    this.pass.drawIndirect.apply(this.pass, arguments);
    this.total = null;
  }
  drawIndexedIndirect() {
    this.pass.drawIndexedIndirect.apply(this.pass, arguments);
    this.total = null;
  }
  executeBundles(bundles) {
    this.pass.executeBundles(bundles);
    this.total = null;
  }
}

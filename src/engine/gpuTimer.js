// Lightweight native frame/pass timing tracker (100% pure WebGPU, zero WebGL2 calls).

export class GpuTimer {
  constructor() {
    this.available = true;
    this.ms = {};
    this.total = 0;
    this.keep = false;
    this._acc = {};
    this._n = 0;
    this._curLabel = null;
    this._curStart = 0;
    this._frameStart = 0;
  }

  beginFrame() {
    this._frameStart = performance.now();
    this._curLabel = null;
    this._frameTotals = {};
  }

  begin(label) {
    const now = performance.now();
    if (this._curLabel) {
      const dt = now - this._curStart;
      this._frameTotals[this._curLabel] = (this._frameTotals[this._curLabel] ?? 0) + dt;
    }
    this._curLabel = label;
    this._curStart = now;
  }

  endFrame() {
    const now = performance.now();
    if (this._curLabel) {
      const dt = now - this._curStart;
      this._frameTotals[this._curLabel] = (this._frameTotals[this._curLabel] ?? 0) + dt;
      this._curLabel = null;
    }
    let sum = 0;
    for (const [k, v] of Object.entries(this._frameTotals)) {
      sum += v;
      this.ms[k] = this.ms[k] !== undefined ? this.ms[k] * 0.9 + v * 0.1 : v;
      if (this.keep) this._acc[k] = (this._acc[k] ?? 0) + v;
    }
    this.total = this.total ? this.total * 0.9 + sum * 0.1 : sum;
    if (this.keep) this._n++;
  }

  drain() {
    const out = {};
    if (this._n > 0) {
      for (const [k, v] of Object.entries(this._acc)) out[k] = v / this._n;
    }
    this._acc = {};
    this._n = 0;
    return out;
  }
}

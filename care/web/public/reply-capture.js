// No output is written, so microphone audio is never fed back to the speakers.
class ReplyCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(1024);
    this.offset = 0;
    this.active = true;
    this.port.onmessage = ({data}) => {
      this.active = false;
      // Include the last, partially filled block when the user taps Next.
      if (data === 'flush') this.port.postMessage({tail:this.chunk.slice(0,this.offset)});
    };
  }

  process(inputs, outputs) {
    if (!this.active) return false;
    const data = inputs[0][0] || outputs[0][0];
    this.chunk.set(data, this.offset);
    this.offset += data.length;
    if (this.offset === this.chunk.length) {
      this.port.postMessage(this.chunk, [this.chunk.buffer]);
      this.chunk = new Float32Array(1024);
      this.offset = 0;
    }
    return true;
  }
}
registerProcessor('reply-capture', ReplyCapture);

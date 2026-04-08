
export class SpeechService {
  private synth: SpeechSynthesis;
  private utterance: SpeechSynthesisUtterance | null = null;
  private onEndCallback: (() => void) | null = null;
  private onBoundaryCallback: ((charIndex: number) => void) | null = null;

  constructor() {
    this.synth = window.speechSynthesis;
  }

  speak(text: string, options: { 
    onEnd?: () => void, 
    onBoundary?: (charIndex: number) => void,
    rate?: number,
    pitch?: number,
    volume?: number
  } = {}) {
    this.cancel();

    // Strip markdown characters (* and #) from text before speech synthesis
    const cleanText = text.replace(/[*#]/g, '');
    this.utterance = new SpeechSynthesisUtterance(cleanText);
    this.utterance.rate = options.rate || 1.0;
    this.utterance.pitch = options.pitch || 1.0;
    this.utterance.volume = options.volume || 1.0;

    this.onEndCallback = options.onEnd || null;
    this.onBoundaryCallback = options.onBoundary || null;

    this.utterance.onend = () => {
      if (this.onEndCallback) this.onEndCallback();
    };

    this.utterance.onboundary = (event) => {
      if (event.name === 'word' && this.onBoundaryCallback) {
        this.onBoundaryCallback(event.charIndex);
      }
    };

    this.synth.speak(this.utterance);
  }

  pause() {
    this.synth.pause();
  }

  resume() {
    this.synth.resume();
  }

  cancel() {
    this.synth.cancel();
    this.utterance = null;
  }

  get isSpeaking() {
    return this.synth.speaking;
  }

  get isPaused() {
    return this.synth.paused;
  }
}

export const speechService = new SpeechService();

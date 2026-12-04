/* Audio del simulador — todo procedural con WebAudio, sin assets.
   El valle suena a lo que es: viento suave entre las cordilleras,
   pájaros de vez en cuando, y claro cuando el jugador construye,
   exporta o recibe un golpe. Nada de música en bucle: el ambiente
   respira, no repite.

   El navegador exige un gesto del usuario antes de sonar — el contexto
   se crea en la primera interacción y el ambiente arranca ahí. */

class ValleAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  muted = false;

  /** Llamar en cualquier gesto del usuario (clic, tecla, toque). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.startAmbient();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.linearRampToValueAtTime(muted ? 0 : 0.5, this.ctx.currentTime + 0.15);
    }
  }

  /** Estado de capas ambientales — se actualiza con la hora del juego. */
  private cricketGain: GainNode | null = null;
  private riverGain: GainNode | null = null;
  private cricketsStarted = false;
  private riverStarted = false;

  /** Llamar cada tanto con la hora de la simulación y el clima activo. */
  updateAmbience(hour: number, heavyWinter: boolean): void {
    if (!this.ctx || !this.master) return;
    const night = hour < 5.5 || hour >= 19;

    // Gallo al amanecer: una sola vez por cruzar las 5:30-6:30.
    if (hour >= 5.5 && hour < 6.5 && !this.muted) this.rooster();

    // Grillos de noche: pulso agudo y ritmico — el sonido del campo vallecaucano.
    if (!this.cricketsStarted) {
      this.cricketsStarted = true;
      this.startCrickets();
    }
    if (this.cricketGain) {
      const target = night && !this.muted ? 0.05 : 0;
      this.cricketGain.gain.linearRampToValueAtTime(target, this.ctx.currentTime + 1.2);
    }

    // El río murmura siempre, más presente de noche cuando todo calla.
    if (!this.riverStarted) {
      this.riverStarted = true;
      this.startRiver();
    }
    if (this.riverGain) {
      const target = this.muted ? 0 : night ? 0.045 : 0.028;
      this.riverGain.gain.linearRampToValueAtTime(target, this.ctx.currentTime + 1.5);
    }

    // Trueno lejano en invierno fuerte: se dispara solo, con poca frecuencia.
    if (heavyWinter && !this.muted && Math.random() < 0.02) this.thunder();
  }

  /** Grillos: tren de pulsos agudos — chirrido sintetizado por anillos. */
  private startCrickets(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    this.cricketGain.connect(this.master);

    const chirpLoop = () => {
      if (!this.ctx || !this.cricketGain) return;
      const now = ctx.currentTime;
      // Serie de 5-8 pulsos rápidos a ~4.2kHz con modulación de anillo.
      const pulses = 5 + Math.floor(Math.random() * 3);
      for (let i = 0; i < pulses; i += 1) {
        const at = now + i * 0.07;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = 4200 + Math.random() * 300;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.5, at + 0.015);
        gain.gain.linearRampToValueAtTime(0, at + 0.05);
        osc.connect(gain).connect(this.cricketGain);
        osc.start(at);
        osc.stop(at + 0.06);
      }
      window.setTimeout(chirpLoop, 700 + Math.random() * 1800);
    };
    chirpLoop();
  }

  /** Murmullo del río: ruido filtrado más brillante que el viento,
      con un burbujeo lento de frecuencias variables. */
  private startRiver(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.6;
    this.riverGain = ctx.createGain();
    this.riverGain.gain.value = 0;
    // El burbujeo: la frecuencia del filtro serpentea lentamente.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.23;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    noise.connect(filter).connect(this.riverGain).connect(this.master);
    noise.start();
  }

  /** Gallo del alba: quiquiriquí sintético — tres sílabas ascendentes
      y una caída final. Lo importante es que se reconozca, no que engañe. */
  private rooster(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + Math.random() * 2;
    const syllables: Array<[number, number, number]> = [
      [0, 880, 0.16], [0.2, 990, 0.14], [0.38, 1100, 0.2], [0.62, 660, 0.3],
    ];
    for (const [offset, freq, dur] of syllables) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const at = now + offset;
      osc.frequency.setValueAtTime(freq, at);
      osc.frequency.linearRampToValueAtTime(freq * 1.15, at + dur * 0.4);
      osc.frequency.linearRampToValueAtTime(freq * 0.85, at + dur);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.045, at + 0.02);
      gain.gain.linearRampToValueAtTime(0, at + dur);
      osc.connect(gain).connect(this.master);
      osc.start(at);
      osc.stop(at + dur + 0.02);
    }
  }

  /** Trueno lejano: explosión de ruido grave con decaimiento largo —
      nunca encima del jugador, siempre del lado de la cordillera. */
  private thunder(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const length = ctx.sampleRate * 1.6;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      const decay = Math.exp(-i / (ctx.sampleRate * 0.5));
      data[i] = (Math.random() * 2 - 1) * decay;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 140;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(now);
  }

  /** Viento: ruido filtrado que respira despacio con un LFO. */
  private startAmbient(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;

    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) data[index] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 0.4;

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = 0.028;

    // El viento sube y baja en olas lentas — como la brisa de la tarde.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.014;
    lfo.connect(lfoGain).connect(this.ambientGain.gain);
    lfo.start();

    noise.connect(filter).connect(this.ambientGain).connect(this.master);
    noise.start();

    this.scheduleBirds();
  }

  /** Pájaros del valle: trinos cortos y espaciados, nunca mecánicos. */
  private scheduleBirds(): void {
    if (!this.ctx) return;
    const chirp = () => {
      if (!this.ctx || !this.master) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const base = 2200 + Math.random() * 1800;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, now);
      // Trino: dos o tres bajadas rápidas de tono
      for (let i = 0; i < 3; i += 1) {
        osc.frequency.setValueAtTime(base * (1 + Math.random() * 0.1), now + i * 0.09);
        osc.frequency.exponentialRampToValueAtTime(base * 0.7, now + i * 0.09 + 0.07);
      }
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.035, now + 0.02);
      gain.gain.linearRampToValueAtTime(0, now + 0.3);
      osc.connect(gain).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.32);
    };
    const loop = () => {
      if (!this.muted && Math.random() < 0.75) chirp();
      window.setTimeout(loop, 4000 + Math.random() * 9000);
    };
    window.setTimeout(loop, 3000);
  }

  /** Golpe seco de obra: madera y cemento al colocar un edificio. */
  playConstruction(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const [offset, freq] of [[0, 140], [0.09, 110]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.5, now + offset + 0.12);
      gain.gain.setValueAtTime(0.25, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(gain).connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    }
  }

  /** Ding de exportación: dos notas claras y alegres — plata que llega. */
  playCoin(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const [offset, freq] of [[0, 1320], [0.07, 1760]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.35);
      osc.connect(gain).connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.36);
    }
  }

  /** Fanfarria pequeña de hito: arpegio ascendente de cuatro notas. */
  playMilestone(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [523, 659, 784, 1047].forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const at = now + index * 0.11;
      gain.gain.setValueAtTime(0.11, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
      osc.connect(gain).connect(this.master!);
      osc.start(at);
      osc.stop(at + 0.52);
    });
  }

  /** Aviso grave de evento adverso: dos pulsos bajos. */
  playWarning(): void {
    if (!this.ctx || !this.master || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const offset of [0, 0.22]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 130;
      gain.gain.setValueAtTime(0.06, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.18);
      osc.connect(gain).connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    }
  }
}

export const audio = new ValleAudio();

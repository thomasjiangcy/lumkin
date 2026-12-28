export class Spring {
  at: number;
  to: number;
  speed = 0;
  readonly #stiffness: number;
  readonly #damping: number;

  constructor(stiffness: number, damping: number, at = 0) {
    this.#stiffness = stiffness;
    this.#damping = damping;
    this.at = at;
    this.to = at;
  }

  step(seconds: number) {
    this.speed += ((this.to - this.at) * this.#stiffness - this.speed * this.#damping) * seconds;
    this.at += this.speed * seconds;
  }
}

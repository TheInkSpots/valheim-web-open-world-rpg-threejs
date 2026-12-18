// Input Manager: Pointer Lock + Unlocked Mouse-Drag Orbit + Keyboard Buffered Actions (input-systems)
export class InputManager {
  public keysDown = new Set<string>();
  private keysPressed = new Set<string>();
  public mouseButtonsDown = new Set<number>();
  private mousePressed = new Set<number>();

  public pointerLocked = false;
  public lookDeltaX = 0;
  public lookDeltaY = 0;
  public wheelDelta = 0;
  private draggingLook = false;
  public modalOpen = true; // Title modal open initially

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);

    canvas.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    canvas.addEventListener("wheel", this.onWheel, { passive: true });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  public requestPointerLock(): void {
    if (this.modalOpen) return;
    if (document.pointerLockElement !== this.canvas) {
      try {
        this.canvas.requestPointerLock?.();
      } catch {
        // Headless or browser prevented pointer lock; unlocked drag & arrow keys remain active
      }
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }
    if (!e.repeat) {
      this.keysPressed.add(e.code);
    }
    this.keysDown.add(e.code);

    if (e.code === "Tab" && !this.modalOpen) {
      e.preventDefault();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private onBlur = (): void => {
    this.keysDown.clear();
    this.mouseButtonsDown.clear();
    this.draggingLook = false;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.modalOpen) return;
    this.mouseButtonsDown.add(e.button);
    this.mousePressed.add(e.button);
    if (e.button === 0 && !this.pointerLocked) {
      this.draggingLook = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    this.mouseButtonsDown.delete(e.button);
    if (e.button === 0) this.draggingLook = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.modalOpen) return;
    if (this.pointerLocked || this.draggingLook) {
      this.lookDeltaX += e.movementX || 0;
      this.lookDeltaY += e.movementY || 0;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.modalOpen) return;
    this.wheelDelta += Math.sign(e.deltaY);
  };

  public isDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  public consumePressed(code: string): boolean {
    if (this.keysPressed.has(code)) {
      this.keysPressed.delete(code);
      return true;
    }
    return false;
  }

  public consumeMousePressed(button: number): boolean {
    if (this.mousePressed.has(button)) {
      this.mousePressed.delete(button);
      return true;
    }
    return false;
  }

  public isMouseDown(button: number): boolean {
    return this.mouseButtonsDown.has(button);
  }

  public consumeLook(): { dx: number; dy: number; wheel: number } {
    const dx = this.lookDeltaX;
    const dy = this.lookDeltaY;
    const wheel = this.wheelDelta;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.wheelDelta = 0;
    return { dx, dy, wheel };
  }

  public endFrame(): void {
    this.keysPressed.clear();
    this.mousePressed.clear();
  }
}

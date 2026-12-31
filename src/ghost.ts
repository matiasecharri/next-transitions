/**
 * Browser back/forward changes the URL first and tells the page afterwards, so
 * the outgoing page cannot be kept waiting while it animates. Instead a frozen
 * copy of it is laid exactly on top, and the exit plays on that copy while React
 * swaps the real page underneath.
 */
export interface Ghost {
  root: HTMLElement;
  /** Original element -> its copy. */
  copies: Map<Element, Element>;
  remove: () => void;
}

export interface ScrollPosition {
  x: number;
  y: number;
}

/** Copies what `cloneNode` leaves out, and defuses what a copy would restart. */
const copyLiveState = (source: Element, copy: Element): void => {
  if (source.scrollTop || source.scrollLeft) {
    copy.scrollTo({
      top: source.scrollTop,
      left: source.scrollLeft,
      behavior: "instant",
    });
  }

  if (source instanceof HTMLInputElement) {
    const input = copy as HTMLInputElement;
    // Two checked radios sharing a name would uncheck the original.
    input.removeAttribute("name");
    input.checked = source.checked;
    if (source.type !== "file") input.value = source.value;
  } else if (
    source instanceof HTMLTextAreaElement ||
    source instanceof HTMLSelectElement
  ) {
    (copy as HTMLTextAreaElement | HTMLSelectElement).value = source.value;
  } else if (source instanceof HTMLCanvasElement) {
    if (source.width && source.height) {
      // WebGL only has pixels to copy with `preserveDrawingBuffer: true`.
      (copy as HTMLCanvasElement).getContext("2d")?.drawImage(source, 0, 0);
    }
  } else if (source instanceof HTMLVideoElement) {
    freezeVideo(source, copy as HTMLVideoElement);
  } else if (source instanceof HTMLAudioElement) {
    copy.remove();
  } else if (source instanceof HTMLIFrameElement) {
    copy.removeAttribute("src");
    copy.removeAttribute("srcdoc");
  }
};

const freezeVideo = (source: HTMLVideoElement, copy: HTMLVideoElement): void => {
  copy.autoplay = false;
  copy.muted = true;
  copy.removeAttribute("src");
  copy.replaceChildren();

  if (!source.videoWidth || source.readyState < 2) return;

  const scale = Math.min(1, source.clientWidth / source.videoWidth || 1);
  const frame = document.createElement("canvas");
  frame.width = source.videoWidth * scale;
  frame.height = source.videoHeight * scale;
  frame.getContext("2d")?.drawImage(source, 0, 0, frame.width, frame.height);
  copy.poster = frame.toDataURL("image/jpeg", 0.8);
};

const animationKey = (animation: Animation): string => {
  const effect = animation.effect as KeyframeEffect | null;
  return `${(animation as CSSAnimation).animationName}|${effect?.pseudoElement ?? ""}`;
};

/** Puts every running animation of the copy at the same point as the original. */
const syncAnimations = (
  root: HTMLElement,
  ghostRoot: HTMLElement,
  copies: Map<Element, Element>,
): void => {
  if (!root.getAnimations || typeof CSSAnimation === "undefined") return;

  // CSS animations start over in a copy.
  const restarted = new Map<Element, Map<string, Animation>>();
  for (const animation of ghostRoot.getAnimations({ subtree: true })) {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    if (!target || animation.timeline !== document.timeline) continue;
    const byKey = restarted.get(target) ?? new Map<string, Animation>();
    byKey.set(animationKey(animation), animation);
    restarted.set(target, byKey);
  }

  for (const animation of root.getAnimations({ subtree: true })) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !effect.target) continue;
    if (animation.timeline !== document.timeline) continue;

    const target = copies.get(effect.target);
    if (!target) continue;

    if (animation instanceof CSSAnimation) {
      const key = animationKey(animation);
      const twin = restarted.get(target)?.get(key);
      if (twin) twin.currentTime = animation.currentTime;
      restarted.get(target)?.delete(key);
      continue;
    }

    // Transitions and scripted animations do not exist on the copy at all.
    const twin = new Animation(
      new KeyframeEffect(target, effect.getKeyframes(), {
        ...effect.getTiming(),
        composite: effect.composite,
        pseudoElement: effect.pseudoElement,
      }),
    );
    if (animation.playState === "running") twin.play();
    twin.currentTime = animation.currentTime;
  }

  // Whatever is left had already ended on the original.
  for (const byKey of restarted.values()) {
    for (const animation of byKey.values()) animation.cancel();
  }
};

export const createGhost = (
  root: HTMLElement,
  scroll: ScrollPosition,
): Ghost => {
  const doc = document.documentElement;
  const rect = root.getBoundingClientRect();
  const clone = root.cloneNode(true) as HTMLElement;

  const sources = [root, ...root.querySelectorAll("*")];
  const clones = [clone, ...clone.querySelectorAll("*")];
  const copies = new Map<Element, Element>();
  sources.forEach((source, index) => {
    const copy = clones[index];
    if (copy) copies.set(source, copy);
  });

  Object.assign(clone.style, {
    position: "absolute",
    top: `${rect.top + window.scrollY}px`,
    left: `${rect.left + window.scrollX}px`,
    width: `${root.offsetWidth}px`,
    height: `${root.offsetHeight}px`,
    maxWidth: "none",
    margin: "0",
    boxSizing: "border-box",
  });

  // A stand-in for the document, inside a scroller the size of the viewport.
  // Scrolling the copy, instead of shifting it, keeps `position: sticky` right.
  const canvas = document.createElement("div");
  Object.assign(canvas.style, {
    position: "relative",
    width: `${doc.scrollWidth}px`,
    height: `${doc.scrollHeight}px`,
  });
  canvas.inert = true;
  canvas.appendChild(clone);

  const ghost = document.createElement("div");
  ghost.setAttribute("data-transition-ghost", "");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed",
    inset: "0",
    zIndex: "0",
    margin: "0",
    padding: "0",
    overflow: "hidden",
    scrollBehavior: "auto",
  });
  ghost.appendChild(canvas);

  // Next to the original, so inherited styles and CSS variables still apply.
  (root.parentElement ?? document.body).appendChild(ghost);
  const placed = ghost.getBoundingClientRect();
  if (placed.top || placed.left) {
    // A transformed ancestor captures fixed positioning.
    document.body.appendChild(ghost);
  }
  ghost.scrollTo({ top: scroll.y, left: scroll.x, behavior: "instant" });

  for (const [source, copy] of copies) {
    try {
      copyLiveState(source, copy);
    } catch {
      // Cross-origin media cannot be read. The copy just shows without it.
    }
  }
  try {
    syncAnimations(root, clone, copies);
  } catch {
    // Worst case, a CSS animation replays on the copy.
  }

  // The incoming page mounts in here. Opacity hides it while leaving its layout
  // measurable, and lets whatever is behind the page show as it leaves.
  const { opacity } = root.style;
  root.style.opacity = "0";

  return {
    root: clone,
    copies,
    remove: () => {
      ghost.remove();
      root.style.opacity = opacity;
    },
  };
};

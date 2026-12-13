"use client";

import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { PlotSource, Scope } from "./data";
import { defaultCamera, describe, sameMark, type Camera, type Display, type Mark, type View } from "./display";
import { clamp, type Point } from "./layout";
import { geometry, interpolate, measureLabels, poseFor, type Geometry, type Pose } from "./projection";
import { Scene } from "./Scene";
import { MarkInfo } from "./Details";

type PlotProps = {
  source: PlotSource;
  scope: Scope;
  plane: Geometry["plane"];
  view: View;
  display: Display;
  camera: Camera;
  setCamera: (camera: Camera) => void;
  hover: Mark | null;
  setHover: (mark: Mark | null) => void;
  pin: Mark | null;
  setPin: (mark: Mark | null) => void;
};

function usePose(view: View, g: Geometry, camera: Camera, display: Display, ready: boolean) {
  const target = useMemo(() => poseFor(view, g, camera, display), [view, g, camera, display]);
  const [frame, setFrame] = useState<{ pose: Pose; labelView: View } | null>(null);
  const previous = useRef<{ view: View; labelView: View; pose: Pose } | null>(null);
  useLayoutEffect(() => {
    if (!ready) return;
    const last = previous.current;
    const intro = !last && view === "fusion";
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finish = () => {
      previous.current = { view, labelView: view, pose: target };
      setFrame(null);
    };
    if (reduce.matches || (!intro && (!last || view === last.view))) {
      finish();
      return;
    }
    const duration = intro ? 900 : 780;
    const start = performance.now();
    let frameId = 0;
    const tick = (now: number) => {
      const t = clamp((now - start) / duration, 0, 1);
      if (t >= 1 || reduce.matches) return finish();
      const pose = last ? interpolate(last.pose, target, t)
        : poseFor(view, g, { ...camera, spacing: 0.4 + (camera.spacing - 0.4) * (1 - (1 - t) ** 3) }, display);
      const labelView = last && t < 0.5 ? last.labelView : view;
      previous.current = { view, pose, labelView };
      setFrame({ pose, labelView });
      frameId = requestAnimationFrame(tick);
    };
    tick(start);
    const timer = window.setTimeout(() => {
      cancelAnimationFrame(frameId);
      finish();
    }, duration + 200);
    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(timer);
    };
  }, [view, g, camera, display, target, ready]);
  return { pose: frame?.pose ?? target, labelView: frame?.labelView ?? view, moving: !!frame };
}

function markAt(target: EventTarget): Mark | null {
  const hit = target instanceof Element ? target.closest<SVGElement>("[data-t]") : null;
  return hit ? { type: hit.dataset.t as Mark["type"], index: Number(hit.dataset.i) } : null;
}

function Tooltip({ point, info, g }: { point: Point; info: ReturnType<typeof describe>; g: Geometry }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tip = ref.current;
    if (!tip) return;
    const [x, y] = point;
    const left = x + 16 + tip.offsetWidth > g.width - 8 ? x - tip.offsetWidth - 14 : x + 16;
    const top = y + 16 + tip.offsetHeight > g.height - 8 ? y - tip.offsetHeight - 14 : y + 16;
    tip.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
  }, [point, g]);
  return <div id="tip" className="tip" role="tooltip" ref={ref}><MarkInfo info={info} compact /></div>;
}

const turns: Record<string, Point> = { ArrowLeft: [6, 0], ArrowRight: [-6, 0], ArrowUp: [0, 4], ArrowDown: [0, -4] };

export function Plot({ source, scope, plane, view, display, camera, setCamera, hover, setHover, pin, setPin }: PlotProps) {
  const plot = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  const [movingPointer, setMovingPointer] = useState(false);
  const [point, setPoint] = useState<Point | null>(null);
  const [touched, setTouched] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const measure = useMemo(() => measureLabels(typeof document === "undefined" ? null :
    document.createElement("canvas").getContext("2d")), []);
  useLayoutEffect(() => {
    const node = plot.current!;
    const resize = () => {
      const width = Math.max(260, node.clientWidth), height = window.innerHeight;
      setSize(old => old.width === width && old.height === height ? old : { width, height });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  const g = useMemo(() => geometry(source, scope, plane, size.width || 840, size.height || 900, measure),
    [source, scope, plane, size, measure]);
  const { pose, labelView, moving } = usePose(view, g, camera, display, size.width > 0);
  const info = useMemo(() => hover && describe(source, scope, hover), [source, scope, hover]);
  const turn = (x: number, y: number) => setCamera({ ...camera,
    yaw: (camera.yaw + x + 540) % 360 - 180, pitch: clamp(camera.pitch + y, 10, 78)
  });
  function clearHover() {
    setPoint(null);
    setHover(null);
  }
  function toggle(mark: Mark | null) {
    setTouched(true);
    setPin(sameMark(mark, pin) ? null : mark);
    if (!mark) clearHover();
  }
  function show(mark: Mark, x: number, y: number) {
    const bounds = plot.current!.getBoundingClientRect();
    if (!sameMark(hover, mark)) setHover(mark);
    setPoint([x - bounds.left, y - bounds.top]);
  }
  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current && current.id === e.pointerId && view === "fusion") {
      const dx = e.clientX - current.x, dy = e.clientY - current.y;
      if (!current.moved && Math.hypot(dx, dy) < 5) return;
      if (!current.moved) {
        e.currentTarget.setPointerCapture(e.pointerId);
        current.moved = true;
        setMovingPointer(true);
        setTouched(true);
        clearHover();
      }
      current.x = e.clientX;
      current.y = e.clientY;
      turn(-dx * 0.35, dy * 0.22);
    } else if (!moving && e.pointerType !== "touch") {
      const mark = markAt(e.target);
      if (mark) show(mark, e.clientX, e.clientY);
      else if (hover) clearHover();
    }
  }
  function endDrag(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    drag.current = null;
    setMovingPointer(false);
    if (e.type === "pointerup" && !current.moved && Math.hypot(e.clientX - current.x, e.clientY - current.y) < 5) {
      toggle(markAt(e.target));
      if (e.pointerType === "touch") clearHover();
    }
  }
  const fusion = view === "fusion";
  return <div id="plot" ref={plot} role="tabpanel" tabIndex={0} aria-labelledby={"tab-" + view}
    className={["plot", !fusion && "flat-view", movingPointer && "dragging", touched && "touched"].filter(Boolean).join(" ")}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return;
      drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    }}
    onPointerMove={pointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
    onClick={e => { if (e.detail === 0) toggle(markAt(e.target)); }}
    onPointerLeave={() => {
      clearHover();
      if (!drag.current?.moved) drag.current = null;
    }}
    onFocus={e => {
      const mark = markAt(e.target);
      if (!mark || !e.target.matches(":focus-visible")) return;
      const bounds = e.target.getBoundingClientRect();
      show(mark, bounds.right, bounds.top + bounds.height / 2);
    }}
    onBlur={clearHover}
    onKeyDown={e => {
      const mark = markAt(e.target);
      if ((e.key === "Enter" || e.key === " ") && mark) {
        e.preventDefault();
        toggle(mark);
      } else if (fusion && (Object.hasOwn(turns, e.key) || e.key === "Home")) {
        e.preventDefault();
        if (e.key === "Home") setCamera({ ...defaultCamera });
        else turn(...turns[e.key]);
      }
    }}>
    {size.width > 0 && <Scene {...{ source, scope, display, view, labelView, g, pose, moving, pin }} active={hover ?? pin} />}
    <div className="hint" aria-hidden="true">
      {fusion && <svg viewBox="0 0 24 24"><path d="M4 12a8 4 0 1 0 16 0 8 4 0 1 0-16 0" /><path d="M17 7l3 1.5L18.5 12" /></svg>}
      <span>{fusion ? "Drag to rotate" : "Hover to read"} · click a mark to pin</span>
    </div>
    {info && point && !movingPointer && <Tooltip point={point} info={info} g={g} />}
  </div>;
}

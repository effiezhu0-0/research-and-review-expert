"use client";

export default function StageProgress({ steps, active }: { steps: string[]; active: number }) {
  return <ol className="flow-progress stage-progress" aria-label="当前阶段进度">{steps.map((step, index) => { const number = index + 1; return <li className={number < active ? "done" : number === active ? "active" : ""} key={step}><button type="button" disabled={number > active} aria-current={number === active ? "step" : undefined}><i>{number < active ? <img src="/icons/step-complete.svg" alt="已完成" /> : number}</i><span>{step}</span></button></li>; })}</ol>;
}

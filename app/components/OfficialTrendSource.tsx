import PlatformLogo from "./PlatformLogo";

export type OfficialTrendSourceData = {
  name: string;
  url?: string;
  summary: string;
  trends: string[];
  images?: Array<{ trendIndex: number; url: string; alt: string }>;
};

export default function OfficialTrendSource({ source, selected, onSelect, disabled }: {
  source: OfficialTrendSourceData;
  selected?: boolean;
  onSelect?: () => void;
  disabled?: boolean;
}) {
  const platform = /pinterest/i.test(source.name) ? "pinterest"
    : /canva/i.test(source.name) ? "canva" : /adobe/i.test(source.name) ? "adobe" : null;
  return <article className={selected ? "is-selected" : undefined}>
    {onSelect && <label className="official-source-selection">
      <input type="checkbox" checked={Boolean(selected)} onChange={onSelect} disabled={disabled} aria-label={`选择${source.name}`} />
    </label>}
    <div className="official-source-heading">
      <strong className="official-source-brand">{platform && <PlatformLogo platform={platform} />}{source.name}</strong>
      {source.url && <a href={source.url} target="_blank" rel="noreferrer">查看来源</a>}
    </div>
    <p>{source.summary}</p>
    <ul>{source.trends.map((trend, index) => <li key={trend}>
      {source.images?.filter((image) => image.trendIndex === index).slice(0, 2).map((image) =>
        <a className="official-trend-image" key={image.url} href={source.url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.url} alt={image.alt || trend} loading="lazy" referrerPolicy="no-referrer" />
        </a>)}
      <span>{trend}</span>
    </li>)}</ul>
  </article>;
}

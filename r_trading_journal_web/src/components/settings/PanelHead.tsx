interface PanelHeadProps {
  title: string;
  sub?: string;
}

export function PanelHead({ title, sub }: PanelHeadProps) {
  return (
    <header className="mb-5">
      <h2 className="text-[19px] font-bold tracking-tight text-fg leading-tight m-0">
        {title}
      </h2>
      {sub && (
        <p className="mt-1 max-w-[580px] text-[13px] leading-[1.5] text-fg-muted">
          {sub}
        </p>
      )}
    </header>
  );
}

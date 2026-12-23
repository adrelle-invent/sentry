import { CircleAlert, RefreshCw } from "lucide-react";

type Props = {
  title: string;
  detail?: string;
  retry?: () => void;
  busy?: boolean;
};

export default function LoadError({ title, detail, retry, busy }: Props) {
  return (
    <div className="card-well flex flex-wrap items-center gap-3 p-4 text-sm">
      <CircleAlert className="shrink-0 text-danger" size={18} aria-hidden="true" />
      <div role="alert" className="min-w-0 flex-1 basis-44">
        <p className="font-medium">{title}</p>
        {detail && <p className="mt-1 break-words text-neutral-foreground">{detail}</p>}
      </div>
      {retry && (
        <button type="button" className="button button-outline button-sm" onClick={retry} disabled={busy}>
          <RefreshCw size={14} aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}

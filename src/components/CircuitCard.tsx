import { useMemo } from "react";
import { Link } from "react-router";
import { renderPreview } from "@/game/renderer";
import type { CircuitData } from "@contracts/types";
import { Eye, Globe, Lock } from "lucide-react";

export interface CircuitCardData {
  id: number;
  name: string;
  description: string | null;
  views: number;
  isPublic?: string;
  updatedAt?: Date;
  data: string;
}

export function CircuitPreview({ data, className }: { data: string; className?: string }) {
  const url = useMemo(() => {
    try {
      return renderPreview(JSON.parse(data) as CircuitData);
    } catch {
      return "";
    }
  }, [data]);
  if (!url) {
    return (
      <div className={`flex items-center justify-center bg-canvas-bg text-[11px] text-muted-foreground ${className ?? ""}`}>
        空电路
      </div>
    );
  }
  return <img src={url} alt="电路预览" className={`bg-canvas-bg object-cover ${className ?? ""}`} style={{ imageRendering: "pixelated" }} />;
}

export default function CircuitCard({ circuit, footer }: { circuit: CircuitCardData; footer?: React.ReactNode }) {
  return (
    <div className="group flex flex-col overflow-hidden rounded-sm border border-border bg-card transition-colors duration-150 hover:border-accent-foreground/40">
      <Link to={`/editor/${circuit.id}`} className="block">
        <CircuitPreview data={circuit.data} className="aspect-[8/5] w-full" />
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-center gap-2">
          <Link to={`/editor/${circuit.id}`} className="truncate text-sm font-medium hover:text-primary">
            {circuit.name}
          </Link>
          {circuit.isPublic != null &&
            (circuit.isPublic === "1" ? (
              <Globe className="h-3.5 w-3.5 shrink-0 text-signal" />
            ) : (
              <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ))}
        </div>
        {circuit.description && (
          <p className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">{circuit.description}</p>
        )}
        <div className="mt-auto flex items-center justify-between pt-2 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Eye className="h-3 w-3" /> {circuit.views}
          </span>
          {footer}
        </div>
      </div>
    </div>
  );
}

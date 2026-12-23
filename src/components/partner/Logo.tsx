import { SporynMark } from "@/components/partner/SporynMark";
export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-xl font-display text-lg font-bold ${
          dark ? "bg-white text-primary" : "bg-primary text-primary-foreground"
        }`}
      >
        <SporynMark className="h-5 w-5" />
      </div>
      <div className="leading-tight">
        <div
          className={`font-display text-[15px] font-bold tracking-tight ${
            dark ? "text-white" : "text-foreground"
          }`}
        >
          Sporyn Partner
        </div>
        <div
          className={`text-[10.5px] font-semibold uppercase tracking-widest ${
            dark ? "text-white/60" : "text-muted-foreground"
          }`}
        >
          Venue Console
        </div>
      </div>
    </div>
  );
}

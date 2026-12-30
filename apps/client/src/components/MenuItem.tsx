import { ArrowRight } from "lucide-react";

interface MenuItemProps {
  title: string;
  icon?: string;
  subtitle: string;
  onClick?: () => void;
  disabled?: boolean;
  comingSoon?: boolean;
}

export function MenuItem({ title, subtitle, onClick, disabled, comingSoon, icon }: MenuItemProps) {
  return (
    <div className="menu-entry flex flex-col gap-1">
      <button
        onClick={onClick}
        disabled={disabled}
        className={`menu-row landscape:max-lg:min-h-16! landscape:max-lg:p-2! flex items-center justify-between w-full px-4 py-3 rounded-xl border text-left ${
          disabled
            ? "border-neutral-700 opacity-50 cursor-not-allowed"
            : "border-neutral-600 hover:border-neutral-400 hover:bg-neutral-800 cursor-pointer"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {icon && (
            <img
              src={`${import.meta.env.BASE_URL}images/branding/${icon}.png`}
              alt=""
              className="size-10 shrink-0 object-contain [image-rendering:pixelated]"
            />
          )}
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-heading text-white text-xl font-light">{title}</span>
            <span className="text-neutral-400 text-xs">{subtitle}</span>
          </div>
        </div>
        <div
          className={`menu-arrow flex items-center justify-center w-8 h-8 rounded-full border ${disabled ? "border-neutral-700" : "border-neutral-500"}`}
        >
          <ArrowRight className="w-4 h-4 text-white" />
        </div>
      </button>
      {comingSoon && <span className="text-blue-400 text-xs px-1">Coming Soon</span>}
    </div>
  );
}

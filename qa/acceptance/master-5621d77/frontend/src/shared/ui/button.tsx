import type { ComponentProps } from "react";
import { Slot } from "radix-ui";
import { cn } from "@/shared/lib/utils";

export function Button({
  asChild = false,
  variant = "default",
  className,
  ...props
}: ComponentProps<"button"> & { asChild?: boolean; variant?: "default" | "outline" | "secondary" }) {
  const Component = asChild ? Slot.Root : "button";
  return (
    <Component
      data-slot="button"
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
        variant === "outline" && "border border-input bg-background text-foreground hover:bg-accent",
        variant === "secondary" && "bg-secondary text-secondary-foreground hover:bg-secondary/75",
        className,
      )}
      {...props}
    />
  );
}

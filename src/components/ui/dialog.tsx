import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;

export function DialogContent({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-bg/80" />
      <DialogPrimitive.Content
        className={cn(
          "nexus-dialog nexus-pop fixed inset-x-4 top-16 z-50 mx-auto flex w-full max-w-lg flex-col overflow-y-auto rounded-3xl border border-line bg-elevated p-4 focus:outline-none",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <DialogPrimitive.Title className="text-lg font-medium">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg" aria-label="Close">
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>
        <div className="mt-4">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

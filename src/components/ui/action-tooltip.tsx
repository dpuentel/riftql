import * as React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  getShortcutBridgeVersion,
  resolveActionShortcut,
  subscribeShortcutBridge,
} from '@/lib/shortcut-bridge';

export interface ActionTooltipProps {
  label: string;
  actionId?: string;
  shortcut?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}

/**
 * Wraps an interactive element with a Radix tooltip (hover/focus + Esc dismissible)
 * displaying the label and active live shortcut (without native `title` overlap).
 */
export function ActionTooltip({
  label,
  actionId,
  shortcut,
  side = 'bottom',
  children,
}: ActionTooltipProps) {
  React.useSyncExternalStore(
    subscribeShortcutBridge,
    getShortcutBridgeVersion,
    getShortcutBridgeVersion,
  );

  const resolvedShortcut = shortcut ?? resolveActionShortcut(actionId);

  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>
        <span>{label}</span>
        {resolvedShortcut && (
          <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono-code text-[0.6875rem] leading-none text-[var(--text-secondary)]">
            {resolvedShortcut}
          </kbd>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

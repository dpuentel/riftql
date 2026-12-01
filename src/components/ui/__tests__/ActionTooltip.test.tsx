import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ActionTooltip } from '@/components/ui/action-tooltip';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { setTauriBridgeAdapter } from '@/lib/tauri';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';

describe('ActionTooltip', () => {
  beforeEach(async () => {
    setTauriBridgeAdapter(null);
    await act(async () => {
      await useSettingsStore.getState().loadSettings({ ...DEFAULT_SETTINGS });
    });
  });

  it('renders a single Radix tooltip with live shortcut without injecting native title overlap', async () => {
    const user = userEvent.setup();

    render(
      <TooltipProvider delayDuration={0}>
        <ActionTooltip label="Send Request" actionId="sendRequest">
          <Button>Send</Button>
        </ActionTooltip>
      </TooltipProvider>,
    );

    const btn = screen.getByRole('button', { name: 'Send' });
    expect(btn.getAttribute('title')).toBeNull();

    await user.hover(btn);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Send Request');
    expect(tooltip.textContent).toMatch(/Ctrl\+Enter|⌘↵/);

    await act(async () => {
      await useSettingsStore.getState().setShortcut('sendRequest', 'Mod+Shift+S');
    });

    const updatedTooltip = await screen.findByRole('tooltip');
    expect(updatedTooltip.textContent).toMatch(/Ctrl\+Shift\+S|⌘⇧S/);
  });
});

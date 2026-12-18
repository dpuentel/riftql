import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppShell } from '@/components/layout/AppShell';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  __resetMockWindowChromeState,
  __setMockWindowChromeState,
  setTauriBridgeAdapter,
} from '@/lib/tauri';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';
import { createEmptyDraft, useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

function renderAppShell() {
  return render(
    <TooltipProvider delayDuration={300}>
      <AppShell />
    </TooltipProvider>,
  );
}

describe('AppShell Linux custom titlebar window controls', () => {
  beforeEach(() => {
    setTauriBridgeAdapter(null);
    __resetMockWindowChromeState();
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS },
      resolvedTheme: 'dark',
      isLoaded: true,
    });
    useWorkspaceStore.setState({
      collections: [],
      folders: [],
      savedRequests: [],
      environments: [
        {
          id: 'env-global',
          name: 'Global',
          isGlobal: true,
          variables: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
      history: [],
      isLoaded: true,
    });
    useTabsStore.setState({
      tabs: [
        {
          id: 'tab-1',
          title: 'Untitled Request',
          draft: createEmptyDraft('rest'),
          isDirty: false,
          isLoading: false,
        },
      ],
      activeTabId: 'tab-1',
    });
  });

  afterEach(() => {
    setTauriBridgeAdapter(null);
    __resetMockWindowChromeState();
  });

  it('hides custom window controls and resize handles when native decorations are active', async () => {
    renderAppShell();

    await waitFor(() => {
      const header = document.querySelector('header')!;
      expect(within(header).getByRole('button', { name: 'Open Settings' })).toBeInTheDocument();
    });

    expect(screen.queryByTestId('window-controls')).not.toBeInTheDocument();
    expect(screen.queryByTestId('window-resize-handles')).not.toBeInTheDocument();
  });

  it('renders custom window controls and 8 resize handles when customTitlebar is enabled and toggles maximize/restore', async () => {
    __setMockWindowChromeState({ customTitlebar: true, maximized: false });

    renderAppShell();

    const controls = await screen.findByTestId('window-controls');
    const minBtn = within(controls).getByRole('button', { name: 'Minimize window' });
    const maxBtn = within(controls).getByRole('button', { name: 'Maximize window' });
    const closeBtn = within(controls).getByRole('button', { name: 'Close window' });

    expect(minBtn).not.toHaveAttribute('title');
    expect(maxBtn).not.toHaveAttribute('title');
    expect(closeBtn).not.toHaveAttribute('title');

    const resizeHandles = screen.getByTestId('window-resize-handles');
    expect(resizeHandles.querySelectorAll('[data-resize-direction]').length).toBe(8);

    fireEvent.click(maxBtn);
    const restoreBtn = await within(controls).findByRole('button', { name: 'Restore window' });
    expect(screen.queryByTestId('window-resize-handles')).not.toBeInTheDocument();

    fireEvent.click(restoreBtn);
    await within(controls).findByRole('button', { name: 'Maximize window' });
    expect(screen.getByTestId('window-resize-handles')).toBeInTheDocument();

    // Double-clicking empty space in header toggles maximize
    const header = document.querySelector('header')!;
    fireEvent.mouseDown(header, { button: 0, detail: 2 });
    await within(controls).findByRole('button', { name: 'Restore window' });
    expect(screen.queryByTestId('window-resize-handles')).not.toBeInTheDocument();

    // Double-clicking interactive controls inside header must NOT toggle maximize
    const settingsBtn = within(header).getByRole('button', { name: 'Open Settings' });
    fireEvent.mouseDown(settingsBtn, { button: 0, detail: 2 });
    const tabEl = screen.getByRole('tab', { name: /Untitled Request/i });
    fireEvent.mouseDown(tabEl, { button: 0, detail: 2 });
    expect(within(controls).getByRole('button', { name: 'Restore window' })).toBeInTheDocument();

    // External resize event syncs state back
    act(() => {
      __setMockWindowChromeState({ maximized: false });
    });
    await within(controls).findByRole('button', { name: 'Maximize window' });
    expect(screen.getByTestId('window-resize-handles')).toBeInTheDocument();
  });
});

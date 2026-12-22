import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/layout/AppShell';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  __resetMockWindowChromeState,
  __setMockWindowChromeState,
  setTauriBridgeAdapter,
  startWindowDragging,
} from '@/lib/tauri';
import { DEFAULT_SETTINGS, useSettingsStore } from '@/store/useSettingsStore';
import { createEmptyDraft, useTabsStore } from '@/store/useTabsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

vi.mock('@/lib/tauri', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tauri')>();
  return {
    ...actual,
    startWindowDragging: vi.fn(actual.startWindowDragging),
  };
});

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
    vi.mocked(startWindowDragging).mockClear();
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
        {
          id: 'env-staging',
          name: 'Staging',
          isGlobal: false,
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

  it('switches environment and opens Manage Environments without triggering window drag from portal options', async () => {
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = () => {};
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }

    const user = userEvent.setup();
    __setMockWindowChromeState({ customTitlebar: true, maximized: false });

    renderAppShell();
    await screen.findByTestId('window-controls');

    // Empty header space still triggers window dragging
    const header = document.querySelector('header')!;
    fireEvent.mouseDown(header, { button: 0, detail: 1 });
    expect(startWindowDragging).toHaveBeenCalledTimes(1);

    vi.mocked(startWindowDragging).mockClear();

    // Switching environment via portaled Radix Select option must not trigger window drag
    const envTrigger = screen.getByRole('combobox', { name: 'Active environment' });
    await user.click(envTrigger);
    const stagingOption = await screen.findByRole('option', { name: 'Staging' });
    await user.click(stagingOption);

    expect(startWindowDragging).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().settings.activeEnvironmentId).toBe('env-staging');

    // Opening Manage Environments… via portaled option must not trigger window drag
    await user.click(envTrigger);
    const manageOption = await screen.findByRole('option', { name: 'Manage Environments…' });
    await user.click(manageOption);

    expect(startWindowDragging).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Manage Environments')).toBeInTheDocument();
  });
});

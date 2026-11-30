// The app-wide toast provider: the imperative `toast` API feeds a small
// external store and <Toaster /> renders it into two persistent live regions.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster, toast } from './index';

// The live regions carry aria-live only, no role: an always-present empty
// role="alert" would be a second match for every page's getByRole('alert').
const liveRegion = (politeness: 'polite' | 'assertive'): HTMLElement => {
  const region = screen
    .getByRole('region', { name: /notifications/i })
    .querySelector<HTMLElement>(`[aria-live="${politeness}"]`);
  if (!region) throw new Error(`no ${politeness} live region rendered`);
  return region;
};
const politeRegion = () => liveRegion('polite');
const assertiveRegion = () => liveRegion('assertive');

const toastItem = (message: string): HTMLElement => {
  const item = screen.getByText(message).closest<HTMLElement>('[data-toast]');
  if (!item) throw new Error(`no toast rendered for "${message}"`);
  return item;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  vi.useRealTimers();
});

describe('Toaster live regions', () => {
  it('renders a polite and an assertive live region before any toast fires', () => {
    render(<Toaster />);

    expect(politeRegion()).toHaveAttribute('aria-live', 'polite');
    expect(politeRegion()).toBeEmptyDOMElement();
    expect(assertiveRegion()).toHaveAttribute('aria-live', 'assertive');
    expect(assertiveRegion()).toBeEmptyDOMElement();
  });

  it('adds no alert or status role to the page while idle', () => {
    render(<Toaster />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('labels the notifications area for assistive technology', () => {
    render(<Toaster />);

    expect(screen.getByRole('region', { name: /notifications/i })).toBeInTheDocument();
  });

  it.each([
    ['success', () => toast.success('Pet saved')],
    ['info', () => toast.info('Pet saved')],
  ])('announces a %s toast politely', (_type, fire) => {
    render(<Toaster />);
    act(() => {
      fire();
    });

    expect(within(politeRegion()).getByText('Pet saved')).toBeInTheDocument();
    expect(within(assertiveRegion()).queryByText('Pet saved')).not.toBeInTheDocument();
  });

  it.each([
    ['error', () => toast.error('Could not save')],
    ['warning', () => toast.warning('Could not save')],
  ])('announces a %s toast assertively', (_type, fire) => {
    render(<Toaster />);
    act(() => {
      fire();
    });

    expect(within(assertiveRegion()).getByText('Could not save')).toBeInTheDocument();
    expect(within(politeRegion()).queryByText('Could not save')).not.toBeInTheDocument();
  });

  it('does not move focus into a new toast', () => {
    render(
      <>
        <button type='button'>Save</button>
        <Toaster />
      </>
    );
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();

    act(() => {
      toast.error('Could not save', { action: { label: 'Retry', onClick: vi.fn() } });
    });

    expect(save).toHaveFocus();
  });
});

describe('toast API', () => {
  it('can be called before the Toaster mounts and shows once it does', () => {
    expect(() => {
      toast.success('Queued early');
    }).not.toThrow();

    render(<Toaster />);

    expect(screen.getByText('Queued early')).toBeInTheDocument();
  });

  it('returns a distinct id per toast that dismisses only that toast', () => {
    render(<Toaster />);
    let firstId = '';
    act(() => {
      firstId = toast.success('First');
      toast.success('Second');
    });

    act(() => {
      toast.dismiss(firstId);
    });

    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
  });

  it('dismisses every toast when called without an id', () => {
    render(<Toaster />);
    act(() => {
      toast.success('First');
      toast.error('Second');
    });

    act(() => {
      toast.dismiss();
    });

    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(screen.queryByText('Second')).not.toBeInTheDocument();
  });
});

describe('auto-dismiss', () => {
  it('removes a success toast after the default 4 seconds', () => {
    render(<Toaster />);
    act(() => {
      toast.success('Pet saved');
    });

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByText('Pet saved')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Pet saved')).not.toBeInTheDocument();
  });

  it('keeps an error toast for the longer default of 6 seconds', () => {
    render(<Toaster />);
    act(() => {
      toast.error('Could not save');
    });

    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText('Could not save')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Could not save')).not.toBeInTheDocument();
  });

  it('honours a custom duration', () => {
    render(<Toaster />);
    act(() => {
      toast.info('Quick note', { duration: 1000 });
    });

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.queryByText('Quick note')).not.toBeInTheDocument();
  });

  it('pauses while hovered and resumes with the remaining time', () => {
    render(<Toaster />);
    act(() => {
      toast.success('Pet saved');
    });
    const item = toastItem('Pet saved');

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.mouseEnter(item);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Pet saved')).toBeInTheDocument();

    fireEvent.mouseLeave(item);
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByText('Pet saved')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Pet saved')).not.toBeInTheDocument();
  });

  it('pauses while focus is inside the toast and resumes once it leaves', () => {
    render(
      <>
        <button type='button'>Elsewhere</button>
        <Toaster />
      </>
    );
    act(() => {
      toast.success('Pet saved');
    });
    const close = screen.getByRole('button', { name: 'Dismiss notification' });

    act(() => {
      close.focus();
    });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Pet saved')).toBeInTheDocument();

    act(() => {
      screen.getByRole('button', { name: 'Elsewhere' }).focus();
    });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Pet saved')).not.toBeInTheDocument();
  });
});

describe('dismissing', () => {
  it('closes a toast from its close button', () => {
    render(<Toaster />);
    act(() => {
      toast.success('Pet saved');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));

    expect(screen.queryByText('Pet saved')).not.toBeInTheDocument();
  });

  it('hides the close button when closeButton is false', () => {
    render(<Toaster closeButton={false} />);
    act(() => {
      toast.success('Pet saved');
    });

    expect(screen.queryByRole('button', { name: 'Dismiss notification' })).not.toBeInTheDocument();
  });

  it('runs the action and then dismisses the toast', () => {
    const onClick = vi.fn();
    render(<Toaster />);
    act(() => {
      toast.error('Could not delete message', { action: { label: 'Retry', onClick } });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Could not delete message')).not.toBeInTheDocument();
  });

  it('closes the focused toast on Escape and leaves the others', () => {
    render(<Toaster />);
    act(() => {
      toast.error('First', { action: { label: 'Retry first', onClick: vi.fn() } });
      toast.error('Second');
    });
    const retry = screen.getByRole('button', { name: 'Retry first' });
    act(() => {
      retry.focus();
    });

    fireEvent.keyDown(retry, { key: 'Escape' });

    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
  });
});

describe('stacking', () => {
  it('shows at most three toasts and queues the rest until a slot frees', () => {
    render(<Toaster />);
    act(() => {
      ['One', 'Two', 'Three', 'Four'].forEach(message => toast.success(message));
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.getByText('Three')).toBeInTheDocument();
    expect(screen.queryByText('Four')).not.toBeInTheDocument();

    fireEvent.click(within(toastItem('One')).getByRole('button', { name: 'Dismiss notification' }));

    expect(screen.getByText('Four')).toBeInTheDocument();
  });

  it('honours a custom visibleToasts limit', () => {
    render(<Toaster visibleToasts={1} />);
    act(() => {
      toast.success('One');
      toast.success('Two');
    });

    expect(screen.getByText('One')).toBeInTheDocument();
    expect(screen.queryByText('Two')).not.toBeInTheDocument();
  });

  it('puts the newest visible toast on top', () => {
    render(<Toaster />);
    act(() => {
      toast.success('Older');
      toast.success('Newer');
    });

    const messages = within(politeRegion())
      .getAllByText(/Older|Newer/)
      .map(node => node.textContent);
    expect(messages).toEqual(['Newer', 'Older']);
  });

  it('does not start a queued toast timer until it is shown', () => {
    render(<Toaster visibleToasts={1} />);
    act(() => {
      toast.success('One');
      toast.success('Two');
    });

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('One')).not.toBeInTheDocument();
    expect(screen.getByText('Two')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByText('Two')).toBeInTheDocument();
  });
});

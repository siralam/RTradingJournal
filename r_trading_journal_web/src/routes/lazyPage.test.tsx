import { Component, Suspense, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyPage } from './lazyPage';
import { pageLoader } from './pageLoaders';
import { reloadOnce } from './reloadOnce';

vi.mock('./reloadOnce', () => ({ reloadOnce: vi.fn() }));
const reload = vi.mocked(reloadOnce);

function Hello({ name }: { name: string }) {
  return <p>Hello {name}</p>;
}
const helloFile = { Hello };

class Catch extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? <p>failed</p> : this.props.children;
  }
}

/** Render, letting React finish what it can (an awaited `act`). */
async function show(page: ReactNode) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
      <Catch>
        <Suspense fallback={<p>loading</p>}>{page}</Suspense>
      </Catch>,
    );
  });
  return result;
}

/** Settle a download and let React redraw. */
const settle = (fn: () => void) =>
  act(async () => {
    fn();
    await new Promise((r) => setTimeout(r, 0));
  });

/** A download the test settles by hand. */
function manualDownload<M>() {
  let resolve!: (m: M) => void;
  let reject!: (e: unknown) => void;
  const download = vi.fn(
    () =>
      new Promise<M>((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  return {
    download,
    resolve: (m: M) => resolve(m),
    reject: (e: unknown) => reject(e),
  };
}

beforeEach(() => {
  reload.mockReset();
});

describe('lazyPage', () => {
  it('shows an already-loaded page at once, never the loading view', async () => {
    const loader = pageLoader(() => Promise.resolve(helloFile));
    await loader.load();
    const Page = lazyPage(loader, (m) => m.Hello);

    // A plain (synchronous) render: the page is there at once, so the
    // loading view never showed on the way.
    render(
      <Suspense fallback={<p>loading</p>}>
        <Page name="Ann" />
      </Suspense>,
    );
    expect(screen.getByText('Hello Ann')).toBeInTheDocument();
    expect(screen.queryByText('loading')).toBeNull();
  });

  it('waits for a file that is not loaded yet', async () => {
    const file = manualDownload<typeof helloFile>();
    const Page = lazyPage(pageLoader(file.download), (m) => m.Hello);

    await show(<Page name="Ben" />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    await settle(() => file.resolve(helloFile));
    expect(await screen.findByText('Hello Ben')).toBeInTheDocument();
    expect(file.download).toHaveBeenCalledTimes(1);
  });

  it('reloads once when the file is gone, and keeps waiting meanwhile', async () => {
    reload.mockResolvedValue(true);
    const file = manualDownload<typeof helloFile>();
    const Page = lazyPage(pageLoader(file.download), (m) => m.Hello);

    await show(<Page name="Cy" />);
    await settle(() => file.reject(new Error('404')));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('failed')).toBeNull();
  });

  it('shows the error when a reload is not allowed, without retrying in a loop', async () => {
    reload.mockResolvedValue(false);
    const download = vi
      .fn<() => Promise<typeof helloFile>>()
      .mockRejectedValue(new Error('offline'));
    const loader = pageLoader(download);
    const Page = lazyPage(loader, (m) => m.Hello);

    await show(<Page name="Di" />);
    expect(await screen.findByText('failed')).toBeInTheDocument();
    // React draws the page again after an error; it must get the same
    // failure, not start a new download each time.
    await settle(() => {});
    expect(download).toHaveBeenCalledTimes(1);
    // The loader itself forgets the failure, so a prefetch (or another page
    // from the same file) asks again.
    await expect(loader.load()).rejects.toThrow('offline');
    expect(download).toHaveBeenCalledTimes(2);
  });
});

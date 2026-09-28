import {
  hashKey,
  QueryClient,
  type DefaultError,
  type DefaultedQueryObserverOptions,
  type QueryKey,
  type QueryObserverOptions,
} from '@tanstack/react-query';

/**
 * Gives the sample answer for a query key, or `undefined` for a query the
 * preview does not know.
 */
export type SampleAnswer = (key: QueryKey) => unknown;

/** Whatever mutation options TanStack accepts (its own bound, reused). */
type AnyMutationOptions = NonNullable<
  Parameters<QueryClient['defaultMutationOptions']>[0]
>;

/** True when two query keys are the same key (TanStack's own comparison). */
export const sameKey = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b);

/**
 * A query cache of its own for a front page preview, so the real app hooks
 * run unchanged but never reach the server (the visitor is not signed in,
 * and the data is not theirs anyway).
 *
 * Every query in this cache gets two options, whatever its hook asked for:
 * - `initialData`: the sample answer, so it is drawn at once and (with
 *   `staleTime: Infinity`) never refetched;
 * - `queryFn`: the sample answer again, or an error for a query the preview
 *   does not know. The hook's own fetch function is never used, so a query
 *   added to a component later shows its error state here instead of
 *   calling the API from the public page.
 *
 * Every mutation (a write, such as editing a price) fails the same way
 * without running its own function, so a previewed component cannot save
 * anything either.
 */
class SampleQueryClient extends QueryClient {
  constructor(private readonly answer: SampleAnswer) {
    super({
      defaultOptions: {
        queries: {
          staleTime: Infinity,
          gcTime: Infinity,
          retry: false,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        },
      },
    });
  }

  override defaultQueryOptions<
    TQueryFnData = unknown,
    TError = DefaultError,
    TData = TQueryFnData,
    TQueryData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = never,
  >(
    options:
      | QueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey,
          TPageParam
        >
      | DefaultedQueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey
        >,
  ): DefaultedQueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryData,
    TQueryKey
  > {
    const defaulted = super.defaultQueryOptions(options);
    const key = defaulted.queryKey;
    // Both are the cached shape (what a fetch returns). TanStack types them
    // apart only for unusual setups, so one sample value serves both.
    return {
      ...defaulted,
      initialData: () => this.answer(key) as TQueryData | undefined,
      queryFn: () => {
        const data = this.answer(key) as TQueryFnData | undefined;
        if (data === undefined) {
          throw new Error(`No sample data for query ${hashKey(key)}`);
        }
        return data;
      },
    };
  }

  override defaultMutationOptions<T extends AnyMutationOptions>(
    options?: T,
  ): T {
    return {
      ...super.defaultMutationOptions(options),
      mutationFn: () => {
        throw new Error('The front page preview cannot save anything');
      },
    };
  }
}

export function createSampleQueryClient(answer: SampleAnswer): QueryClient {
  return new SampleQueryClient(answer);
}

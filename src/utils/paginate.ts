/*
    Same response shape and paging math as mongoose-aggregate-paginate-v2
    (default labels), so the API's paginated responses do not change.
*/
export interface PaginatedResult<T> {
  docs: T[];
  totalDocs: number;
  limit: number;
  page: number;
  totalPages: number;
  pagingCounter: number;
  hasPrevPage: boolean;
  hasNextPage: boolean;
  prevPage: number | null;
  nextPage: number | null;
}

export const toSkipTake = (
  page: number,
  limit: number,
): { skip: number; take: number } => ({
  skip: (page - 1) * limit,
  take: limit,
});

export function buildPage<T>(
  docs: T[],
  totalDocs: number,
  page: number,
  limit: number,
): PaginatedResult<T> {
  const totalPages = Math.ceil(totalDocs / limit) || 1;
  return {
    docs,
    totalDocs,
    limit,
    page,
    totalPages,
    pagingCounter: (page - 1) * limit + 1,
    hasPrevPage: page > 1,
    hasNextPage: page < totalPages,
    prevPage: page > 1 ? page - 1 : null,
    nextPage: page < totalPages ? page + 1 : null,
  };
}

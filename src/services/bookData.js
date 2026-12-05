// The book page and administration share these basic book fields.
export function bookDetails(book) {
  return {
    id: book._id.toString(),
    title: book.title,
    author: book.author,
    genre: book.genre,
    type: book.type,
    ageGroup: book.ageGroup,
    publicationYear: book.publicationYear ?? null,
    description: book.description ?? null,
    coverUrl: book.coverUrl ?? null,
    status: book.status,
    shelf: book.shelf ? { code: book.shelf.code, genre: book.shelf.genre } : null,
  };
}

// The same component is copied into both apps.
export const makeRows = () =>
  Array.from({ length: 100 }, (_, i) => ({ id: i, name: `Product ${i}`, price: (i * 7.13).toFixed(2), stock: i % 9 }));

export function Table({ title, rows }) {
  return (
    <main>
      <h1>{title}</h1>
      <table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={row.stock ? "in" : "out"}>
              <td>{row.name}</td>
              <td>${row.price}</td>
              <td>{row.stock ? `${row.stock} left` : "Sold out"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

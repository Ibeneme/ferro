import { Counter, Where } from "../../components/Parts.jsx";
export const load = ({ request }) => ({ page: new URL(request.url).pathname });
export default ({ data, children }) => <div><Counter name="shop" /><Where page={data.page} />{children}</div>;

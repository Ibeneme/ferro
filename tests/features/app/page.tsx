import { Image } from "ferrojs";
import Tools from "@/lib/Tools";
export const metadata = { title: "Features", description: "All of them", icon: "/photo.png" };
export default () => <main><Tools /><Image src="/photo.png" alt="A photo" width={400} height={300} /></main>;

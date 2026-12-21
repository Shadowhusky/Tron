import { useMediaQuery } from "./useMediaQuery";

/** Whether the window has room for the sidebar beside the work. Otherwise it lives in a drawer. */
export const useSidebarDocks = () => useMediaQuery("(min-width: 860px) and (pointer: fine), (min-width: 1000px)");

/** The two endings of a web page's file: they are the same kind. */
export const isWebPage = (extension: string): boolean => extension === ".html" || extension === ".htm";

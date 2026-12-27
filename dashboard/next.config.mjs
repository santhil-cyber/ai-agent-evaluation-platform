// PAGES_BASE_PATH is set only for GitHub Pages, which serves from /<repository>.
export default {
  output: "export",
  devIndicators: false,
  basePath: process.env.PAGES_BASE_PATH || "",
};

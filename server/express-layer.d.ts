declare module "express/lib/router/layer.js" {
  const Layer: { prototype: { handle_request: Function } };
  export default Layer;
}

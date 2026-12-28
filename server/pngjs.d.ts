declare module "pngjs" {
  type ImageData = {width:number; height:number; data:Buffer};
  export const PNG:{sync:{read(data:Buffer):ImageData; write(image:ImageData):Buffer}};
}

// 选择文件和实际上传共用文件名合同。真实字节仍由服务端独立校验。
export function imageNameIssue(name) {
  if(typeof name!=='string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,120}\.[\p{L}\p{N}]+$/u.test(name)){
    return '图片文件名不符合要求';
  }
  if(!/\.(png|jpe?g|webp|gif)$/i.test(name)){
    return '不支持 '+name.split('.').at(-1).toUpperCase()+' 格式，请选择 PNG、JPEG、WebP 或 GIF';
  }
  return '';
}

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

// 本地预览和上传检查同一组栅格格式。服务端仍独立核对完整请求。
export function imageFormat(name,type,bytes) {
  const ext=name.toLowerCase().split('.').at(-1).replace(/^jpg$/,'jpeg');
  if(type!=='image/'+ext)return false;
  const at=(pos,text)=>[...text].every((c,i)=>bytes[pos+i]===c.charCodeAt(0));
  switch(ext){
    case 'png':return bytes.length>44 && at(0,'\x89PNG\r\n\x1a\n')
      && at(12,'IHDR') && at(bytes.length-8,'IEND');
    case 'jpeg':return bytes.length>12 && at(0,'\xff\xd8\xff') && at(bytes.length-2,'\xff\xd9');
    case 'gif':return bytes.length>13 && (at(0,'GIF87a') || at(0,'GIF89a')) && bytes.at(-1)===59;
    case 'webp':return bytes.length>20 && at(0,'RIFF') && at(8,'WEBP') && at(12,'VP8')
      && new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)+8===bytes.length;
    default:return false;
  }
}

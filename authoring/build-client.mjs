import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import webpack from 'webpack';

const local=relative=>fileURLToPath(new URL(relative,import.meta.url));

// 私稿服务只提供 /app.js。编译结果留在内存中，不走公开站点的构建目录。
export async function buildClient({entry='./client/main.tsx',library}={}) {
  const compiler=webpack({
    context:local('./'),
    entry,
    mode:'production',
    target:'web',
    devtool:false,
    cache:false,
    performance:false,
    // 串接模块会把本机相对目录写入分隔注释。保留各模块边界和依赖自带的许可注释。
    optimization:{minimize:false,concatenateModules:false},
    resolve:{extensions:['.tsx','.ts','...']},
    module:{rules:[{
      test:/\.tsx?$/,
      include:local('./client/'),
      loader:local('./typescript-loader.cjs')
    }]},
    output:{filename:'app.js',library}
  });
  try {
    compiler.hooks.shouldEmit.tap('Authoring',()=>false);
    const stats=await promisify(compiler.run.bind(compiler))();
    if(stats.hasErrors() || stats.hasWarnings()) {
      const details=stats.toString({all:false,errors:true,warnings:true});
      throw new Error('作者端编译失败\n'+details);
    }
    const assets=stats.compilation.getAssets();
    if(assets.length!==1 || assets[0].name!=='app.js') {
      throw new Error('作者端只允许一个独立脚本');
    }
    return assets[0].source.buffer().toString('utf8');
  } finally {
    await promisify(compiler.close.bind(compiler))();
  }
}

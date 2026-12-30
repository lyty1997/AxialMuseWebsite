const ts=require('typescript');
const {compilerOptions}=require('./tsconfig.json');
const {options,errors}=ts.convertCompilerOptionsFromJson(compilerOptions,__dirname);

// webpack 逐文件转译。完整类型检查仍由 tsc -p authoring 单独完成。
module.exports=function transpile(source) {
  const result=ts.transpileModule(source,{
    fileName:this.resourcePath,
    compilerOptions:{...options,noEmit:false},
    reportDiagnostics:true
  });
  for(const diagnostic of [...errors,...result.diagnostics]){
    this.emitError(new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText,'\n')));
  }
  return result.outputText;
};

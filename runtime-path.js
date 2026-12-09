'use strict';
const path=require('node:path');
function runtimeDirectory(config,{sourceDirectory,appData}){
  if(config.portable){
    if(typeof config.release!=='string'||!/^v[0-9][a-zA-Z0-9._-]{0,60}$/.test(config.release))throw new Error('Invalid runtime release');
    return path.join(appData,'GPT Chat','runtime',config.release);
  }
  return path.resolve(sourceDirectory,config.directory||'.');
}
module.exports={runtimeDirectory};

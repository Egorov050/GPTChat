'use strict';
function checkScreenPermission(status) {
  if(status==='denied'||status==='restricted')throw new Error('Доступ к экрану не разрешён для текущей версии GPT Chat. Включите GPT Chat в macOS → Конфиденциальность и безопасность → Запись экрана и звука системы, затем перезапустите приложение.');
}
module.exports={checkScreenPermission};

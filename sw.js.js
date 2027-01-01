self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>{
  let d={};try{d=e.data.json()}catch(x){}
  e.waitUntil(self.registration.showNotification(d.title||"Namaz Prayer Times",{
    body:d.body||"It is time for prayer.",icon:"icon-192.png",badge:"icon-192.png",
    tag:d.prayer||"namaz",data:{prayer:d.prayer||""}}));
});
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  const p=e.notification.data&&e.notification.data.prayer;
  const url=new URL(p?"./?adhan="+encodeURIComponent(p):"./",self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(async l=>{
    if(l[0]){await l[0].focus();if(p&&l[0].navigate)return l[0].navigate(url).catch(()=>{});return}
    return self.clients.openWindow(url);
  }));
});

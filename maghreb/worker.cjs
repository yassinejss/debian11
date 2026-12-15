const McBot=require('./bot/mc'),dns=require('dns').promises,net=require('net');
let bot,cfg;
const send=m=>{if(process.connected)process.send(m,()=>{})}, clean=s=>cfg.password?String(s).split(cfg.password).join('***'):String(s);
const priv=a=>net.isIPv4(a)?/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(a):!/^[23]/.test(a);
process.on('message',async c=>{cfg=c;
 const r=await dns.lookup(c.host).catch(()=>null);
 if(!r||(priv(r.address)&&!c.allowPrivate)){send({log:'Host is unresolvable or private',state:'error'});return process.exit(2);}
 bot=new McBot({...c,reconnectDelay:10000,loginDelay:3000,smpDelay:5000,afkDelay:5000,antiAfkMove:true,autoRegister:false});
 bot.on('log',l=>send({log:clean(l)}));
 let last=process.cpuUsage();
 setInterval(()=>{const d=process.cpuUsage(last);last=process.cpuUsage();send({cpu:(d.user+d.system)/20000,state:bot.state,startedAt:bot.state==='offline'?null:bot.startedAt,rss:process.memoryUsage().rss})},2000);
 bot.start();});
const quit=()=>{bot?.stop();setTimeout(()=>process.exit(0),500)};
process.on('SIGTERM',quit);process.on('disconnect',quit);

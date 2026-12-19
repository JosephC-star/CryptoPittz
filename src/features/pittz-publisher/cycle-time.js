// Explicit Central-time input, independent of the browser/device timezone.
const zone='America/Chicago';
const formatter=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const parts=ms=>Object.fromEntries(formatter.formatToParts(new Date(ms)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
export function centralDateTimeToUnix(value){
 if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw Error('Choose a complete date and time in Central time.');
 const [year,month,day,hour,minute]=value.match(/\d+/g).map(Number),local=Date.UTC(year,month-1,day,hour,minute),wanted={year:String(year),month:String(month).padStart(2,'0'),day:String(day).padStart(2,'0'),hour:String(hour).padStart(2,'0'),minute:String(minute).padStart(2,'0')};
 const matches=[5,6].map(offset=>local+offset*3600000).filter(ms=>{const actual=parts(ms);return Object.entries(wanted).every(([k,v])=>actual[k]===v);});
 if(matches.length!==1)throw Error(matches.length?'This Central time occurs twice during the daylight-saving change. Choose a different time.':'This date or Central time does not exist. Choose a valid time.');
 return matches[0]/1000;
}
export const formatCycleTime=seconds=>new Date(seconds*1000).toLocaleString('en-US',{timeZone:zone,timeZoneName:'short'});

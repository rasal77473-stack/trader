import {pbkdf2Sync,randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const first=['Ayaan','Mariam','Zayd','Aisha','Rayan','Nour','Adam','Hana','Ibrahim','Sara','Yusuf','Lina','Amina','Omar','Hiba','Bilal','Safiya','Taha','Salma','Hamza','Yara','Zain','Fatima','Nabil'];
const last=['Rahman','Latif','Hassan','Karim','Iqbal','Nasser','Farooq','Saeed','Ali','Salim','Khan','Mansoor'];
const hash=(pass)=>{let salt=randomBytes(16);return salt.toString('hex')+':'+pbkdf2Sync(pass,salt,100000,32,'sha256').toString('hex')};
const f=[{id:'ADMIN',name:'Department Head',role:'admin',class:null,password:hash('CCX-Admin-2026!')}, ...Array.from({length:4},(_,i)=>({id:'BRK00'+(i+1),name:'Broker 0'+(i+1),role:'broker',class:null,password:hash('CCX-Broker-2026!')})),...Array.from({length:48},(_,i)=>({id:'STU'+String(i+1).padStart(3,'0'),name:first[i%24]+' '+last[Math.floor(i/4)%12],role:'student',class:i%12+1,alias:'Trader '+randomBytes(3).toString('hex').toUpperCase(),password:hash('CCX-Student-2026!')}))];
writeFileSync('worker/fixtures.ts','// Fictional accounts only. Password hashes generated with independent salts.\nexport const fixtures = '+JSON.stringify(f)+';\n');

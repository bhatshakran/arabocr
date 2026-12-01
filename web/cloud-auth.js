/* Cloud accounts are optional. Reading, downloaded packs and personal study data remain local. */
import { createClient } from '@supabase/supabase-js';
let client, session, callback, accountDialog;
let statusEls = [];
const language = () => document.documentElement.lang;
const label = (en,ar,ur) => language()==='ar' ? ar : language()==='ur' ? ur : en;
const tr = () => ({
  signIn:label('Sign in','تسجيل الدخول','سائن ان'),
  signOut:label('Sign out','تسجيل الخروج','سائن آؤٹ'),
  title:label('Mutalaah AI access','الوصول إلى مطالعة AI','مطالعہ AI تک رسائی'),
  email:label('Email address','البريد الإلكتروني','ای میل'),
  code:label('Verification code','رمز التحقق','تصدیقی کوڈ'),
  send:label('Send code','إرسال الرمز','کوڈ بھیجیں'),
  verify:label('Verify code','تحقق من الرمز','کوڈ کی تصدیق'),
  close:label('Close','إغلاق','بند کریں'),
  notice:label('Reading is free without an account. Cloud analysis sends selected text and page images to Mutalaah and its processing providers. Your library and notes stay on this device.','القراءة متاحة دون حساب. يرسل التحليل السحابي النص والصور المحددة إلى مطالعة ومقدمي المعالجة. تبقى مكتبتك وملاحظاتك على جهازك.','پڑھنے کے لیے اکاؤنٹ ضروری نہیں۔ کلاؤڈ تجزیہ منتخب متن اور تصاویر سروس کو بھیجتا ہے۔ کتب اور نوٹس آپ کے آلے پر رہتے ہیں۔'),
});

function notify(next) {
  const old=session?.user?.id || '';
  session=next || null;
  for(const el of statusEls) {
    el.textContent=session ? tr().signOut : tr().signIn;
    el.title=session ? (session.user.email || tr().signOut) : tr().title;
  }
  // Avoid calling auth APIs from inside the Supabase auth event callback.
  if(old!==(session?.user?.id||'')) setTimeout(()=>callback?.(Boolean(session)),0);
}
export async function getAccessToken() {
  if(!client || !session) return '';
  const {data,error}=await client.auth.getSession();
  if(error) { notify(null); return ''; }
  return data.session?.access_token || '';
}
function node(tag, text, cls) {
  const el=document.createElement(tag); if(text) el.textContent=text; if(cls)el.className=cls; return el;
}
function input(type, autocomplete, name) {
  const el=node('input'); el.type=type; el.name=name;el.autocomplete=autocomplete;el.required=true;return el;
}
function openLogin() {
  if(accountDialog?.open)return;
  accountDialog?.remove();
  const strings=tr(), dialog=node('dialog',null,'cloud-dialog'); accountDialog=dialog;
  dialog.setAttribute('aria-labelledby','cloudLoginTitle');
  const form=node('form'); const h=node('h2',strings.title);h.id='cloudLoginTitle';
  const description=node('p',strings.notice),emailLabel=node('label',strings.email),email=input('email','email','email'); email.maxLength=254;emailLabel.append(email);
  const codeLabel=node('label',strings.code), code=input('text','one-time-code','code');code.inputMode='numeric';code.pattern='[0-9]{6,8}';code.maxLength=8;codeLabel.append(code);codeLabel.hidden=true;code.required=false;
  const message=node('p');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
  const footer=node('footer'),cancel=node('button',strings.close,'cloud-secondary'),submit=node('button',strings.send,'cloud-primary');cancel.type='button';submit.type='submit';footer.append(cancel,submit);form.append(h,description,emailLabel,codeLabel,message,footer);dialog.append(form);document.body.append(dialog);
  cancel.onclick=()=>dialog.close();
  let sentEmail='';
  form.addEventListener('submit',async event=>{
    event.preventDefault();submit.disabled=true;message.textContent=label('Please wait…','يرجى الانتظار…','انتظار کریں…');
    try {
      if(!sentEmail){
        const address=email.value.trim();
        const {error}=await client.auth.signInWithOtp({email:address,options:{shouldCreateUser:import.meta.env?.VITE_MUTALAAH_ALLOW_SIGNUP==='1'}});
        if(error)throw error;
        sentEmail=address;email.readOnly=true;codeLabel.hidden=false;code.required=true;submit.textContent=strings.verify;code.focus();
        message.textContent=label('Check your email for a code.','تحقق من بريدك الإلكتروني.','اپنی ای میل میں کوڈ دیکھیں۔');
      }else{
        const {data,error}=await client.auth.verifyOtp({email:sentEmail,token:code.value.trim(),type:'email'});
        if(error||!data.session)throw error||new Error('No session');
        notify(data.session);dialog.close();
      }
    }catch{message.textContent=label('Could not sign in. Check the code, email or beta invitation and try again.','تعذر تسجيل الدخول. تحقق من الرمز والبريد أو الدعوة وحاول مرة أخرى.','سائن ان نہیں ہوا۔ کوڈ، ای میل یا دعوت چیک کریں۔');}
    finally{submit.disabled=false;}
  });
  dialog.showModal();email.focus();
}
async function accountClick(){
  if(!session){openLogin();return;}
  // Sign out only the cloud session; never wipe the local library.
  try { await client.auth.signOut({scope:'local'}); } catch { /* Clear local session UI below. */ }
  try { sessionStorage.removeItem("mutalaah.cloud.auth.v1"); } catch {}
  notify(null);
}
export async function initializeCloudAuth(config,onChange){
  if(client)return;
  callback=onChange;
  client=createClient(config.url,config.key,{auth:{persistSession:true,storage:window.sessionStorage,storageKey:"mutalaah.cloud.auth.v1",autoRefreshToken:true,detectSessionInUrl:false}});
  statusEls=['cloudHomeAccount','cloudReaderAccount'].map(id=>document.getElementById(id)).filter(Boolean);
  for(const el of statusEls){el.hidden=false;el.addEventListener('click',accountClick);}
  client.auth.onAuthStateChange((_event,next)=>notify(next));
  const {data}=await client.auth.getSession(); notify(data?.session||null);
  // Refresh language labels when the user changes the UI language.
  new MutationObserver(()=>{for(const el of statusEls)el.textContent=session?tr().signOut:tr().signIn;}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  onChange(Boolean(session));
}

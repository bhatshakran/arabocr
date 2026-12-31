/* Cloud accounts are optional. Reading, downloaded packs and personal study data remain local. */
import { createClient } from '@supabase/supabase-js';
let client, session, callback, accountDialog;
let statusEls = [];
const language = () => document.documentElement.lang;
const label = (en,ar,ur) => language()==='ar' ? ar : language()==='ur' ? ur : en;
const tr = () => ({
  signIn:label('Sign in','تسجيل الدخول','سائن ان'),
  signUp:label('Create account','إنشاء حساب','اکاؤنٹ بنائیں'),
  signOut:label('Sign out','تسجيل الخروج','سائن آؤٹ'),
  title:label('Mutalaah AI access','الوصول إلى مطالعة AI','مطالعہ AI تک رسائی'),
  email:label('Email address','البريد الإلكتروني','ای میل'),
  password:label('Password','كلمة المرور','پاس ورڈ'),
  code:label('Verification code','رمز التحقق','تصدیقی کوڈ'),
  sendCode:label('Send code','إرسال الرمز','کوڈ بھیجیں'),
  resendCode:label('Resend code','إعادة إرسال الرمز','کوڈ دوبارہ بھیجیں'),
  verify:label('Verify code','تحقق من الرمز','کوڈ کی تصدیق'),
  useOtp:label('Use email code instead','استخدم رمز البريد بدلًا من كلمة المرور','پاس ورڈ کے بجائے ای میل کوڈ استعمال کریں'),
  usePassword:label('Use password instead','استخدم كلمة المرور','پاس ورڈ استعمال کریں'),
  close:label('Close','إغلاق','بند کریں'),
  notice:label(
    'Sign in or create a free account for cloud AI & OCR. Selected text and page images are sent to Mutalaah processing providers. Your books and notes stay on this device.',
    'سجّل الدخول أو أنشئ حسابًا للوصول إلى الذكاء الاصطناعي والتعرف الضوئي السحابي. تبقى كتبك وملاحظاتك على جهازك.',
    'کلاؤڈ AI اور OCR کے لیے سائن ان کریں یا اکاؤنٹ بنائیں۔ آپ کی کتابیں اور نوٹس اسی آلے پر رہتے ہیں۔'
  ),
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
  const el=node('input'); el.type=type; el.name=name; el.autocomplete=autocomplete; el.required=true; return el;
}

function openLogin() {
  if(accountDialog?.open) return;
  accountDialog?.remove();
  const strings=tr(), dialog=node('dialog',null,'cloud-dialog'); accountDialog=dialog;
  dialog.setAttribute('aria-labelledby','cloudLoginTitle');

  const form=node('form');
  const h=node('h2',strings.title); h.id='cloudLoginTitle';
  const description=node('p',strings.notice);

  // Mode switcher (Sign in / Create account)
  const tabs=node('div');
  tabs.style.cssText='display:flex;gap:8px;margin-bottom:12px;';
  const tabSignIn=node('button',strings.signIn,'cloud-primary'); tabSignIn.type='button'; tabSignIn.style.flex='1';
  const tabSignUp=node('button',strings.signUp,'cloud-secondary'); tabSignUp.type='button'; tabSignUp.style.flex='1';
  tabs.append(tabSignIn,tabSignUp);

  const emailLabel=node('label',strings.email), email=input('email','email','email'); email.maxLength=254; emailLabel.append(email);
  const passLabel=node('label',strings.password), password=input('password','current-password','password'); password.minLength=6; password.maxLength=128; passLabel.append(password);
  const codeLabel=node('label',strings.code), code=input('text','one-time-code','code'); code.inputMode='numeric'; code.pattern='[0-9]{6,8}'; code.maxLength=8; codeLabel.append(code);

  const altLink=node('button',strings.useOtp,'cloud-secondary');
  altLink.type='button';
  altLink.style.cssText='margin-top:4px;font-size:0.85em;';

  const resendBtn=node('button',strings.resendCode,'cloud-secondary');
  resendBtn.type='button';
  resendBtn.hidden=true;

  const message=node('p'); message.setAttribute('role','status'); message.setAttribute('aria-live','polite');
  const footer=node('footer');
  const cancel=node('button',strings.close,'cloud-secondary'); cancel.type='button';
  const submit=node('button',strings.signIn,'cloud-primary'); submit.type='submit';
  footer.append(cancel,resendBtn,submit);

  form.append(h,description,tabs,emailLabel,passLabel,codeLabel,altLink,message,footer);
  dialog.append(form);
  document.body.append(dialog);
  cancel.onclick=()=>dialog.close();

  // mode: 'signin' | 'signup' | 'otp'
  let mode='signin';
  let pendingEmail='';
  let pendingType='';

  function syncUi() {
    const verifying=Boolean(pendingEmail);
    tabSignIn.className=(mode==='signup') ? 'cloud-secondary' : 'cloud-primary';
    tabSignUp.className=(mode==='signup') ? 'cloud-primary' : 'cloud-secondary';
    tabs.hidden=verifying;

    email.readOnly=verifying;
    const showPass=!verifying && (mode==='signin' || mode==='signup');
    passLabel.hidden=!showPass;
    password.required=showPass;
    password.autocomplete=mode==='signup' ? 'new-password' : 'current-password';

    codeLabel.hidden=!verifying;
    code.required=verifying;
    resendBtn.hidden=!verifying;

    altLink.hidden=verifying || mode==='signup';
    altLink.textContent=mode==='otp' ? strings.usePassword : strings.useOtp;

    if(verifying) submit.textContent=strings.verify;
    else if(mode==='signup') submit.textContent=strings.signUp;
    else if(mode==='otp') submit.textContent=strings.sendCode;
    else submit.textContent=strings.signIn;
  }

  function switchMode(next) {
    mode=next; pendingEmail=''; pendingType='';
    code.value=''; message.textContent='';
    syncUi();
  }

  tabSignIn.onclick=()=>switchMode('signin');
  tabSignUp.onclick=()=>switchMode('signup');
  altLink.onclick=()=>switchMode(mode==='otp' ? 'signin' : 'otp');

  resendBtn.onclick=async ()=>{
    if(!pendingEmail) return;
    resendBtn.disabled=true;
    try {
      const {error}=pendingType==='signup'
        ? await client.auth.resend({type:'signup',email:pendingEmail})
        : await client.auth.signInWithOtp({email:pendingEmail,options:{shouldCreateUser:false}});
      if(error) throw error;
      message.textContent=label('A new code was sent to your email.','تم إرسال رمز جديد إلى بريدك الإلكتروني.','آپ کی ای میل پر نیا کوڈ بھیج دیا گیا ہے۔');
    } catch (err) {
      message.textContent=err?.message || label('Could not resend code.','تعذر إعادة إرسال الرمز.','کوڈ دوبارہ نہیں بھیجا جا سکا۔');
    } finally {
      resendBtn.disabled=false;
    }
  };

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    submit.disabled=true;
    message.textContent=label('Please wait…','يرجى الانتظار…','انتظار کریں…');
    try {
      const address=email.value.trim();

      if(pendingEmail) {
        const {data,error}=await client.auth.verifyOtp({email:pendingEmail,token:code.value.trim(),type:pendingType});
        if(error || !data.session) throw error || new Error('Invalid or expired verification code.');
        notify(data.session);
        dialog.close();
        return;
      }

      if(mode==='signin') {
        const {data,error}=await client.auth.signInWithPassword({email:address,password:password.value});
        if(error || !data.session) throw error || new Error('Invalid email or password.');
        notify(data.session);
        dialog.close();
      } else if(mode==='signup') {
        const {data,error}=await client.auth.signUp({email:address,password:password.value});
        if(error) throw error;
        if(data?.user?.identities && data.user.identities.length===0) {
          throw new Error(label('An account with this email already exists. Try signing in.','يوجد حساب بهذا البريد بالفعل. جرّب تسجيل الدخول.','اس ای میل سے اکاؤنٹ پہلے سے موجود ہے۔ سائن ان کریں۔'));
        }
        if(data?.session) { notify(data.session); dialog.close(); return; }
        pendingEmail=address; pendingType='signup';
        syncUi(); code.focus();
        message.textContent=label('Check your email for the 6-digit verification code.','تحقق من بريدك الإلكتروني للحصول على رمز التحقق.','تصدیقی کوڈ کے لیے اپنی ای میل چیک کریں۔');
      } else {
        const {error}=await client.auth.signInWithOtp({email:address,options:{shouldCreateUser:false}});
        if(error) throw error;
        pendingEmail=address; pendingType='email';
        syncUi(); code.focus();
        message.textContent=label('Check your email for a login code.','تحقق من بريدك الإلكتروني للحصول على رمز الدخول.','لاگ ان کوڈ کے لیے اپنی ای میل چیک کریں۔');
      }
    } catch (err) {
      message.textContent=err?.message || label('Authentication failed. Please try again.','فشلت المصادقة. حاول مرة أخرى.','تصدیق ناکام رہی۔ دوبارہ کوشش کریں۔');
    } finally {
      submit.disabled=false;
    }
  });

  syncUi();
  dialog.showModal();
  email.focus();
}

async function accountClick(){
  if(!session){openLogin();return;}
  // Sign out only the cloud session; never wipe the local library.
  try { await client.auth.signOut({scope:'local'}); } catch { /* Clear local session UI below. */ }
  try { localStorage.removeItem("mutalaah.cloud.auth.v1"); sessionStorage.removeItem("mutalaah.cloud.auth.v1"); } catch {}
  notify(null);
}
export async function initializeCloudAuth(config,onChange){
  if(client){ callback=onChange; onChange(Boolean(session)); return; }
  if(!config?.url || !config?.key) throw new Error('Supabase URL and publishable key are required.');
  callback=onChange;
  client=createClient(config.url,config.key,{auth:{persistSession:true,storage:window.localStorage,storageKey:"mutalaah.cloud.auth.v1",autoRefreshToken:true,detectSessionInUrl:false}});
  statusEls=['cloudHomeAccount','cloudReaderAccount'].map(id=>document.getElementById(id)).filter(Boolean);
  for(const el of statusEls){el.hidden=false;el.addEventListener('click',accountClick);}
  client.auth.onAuthStateChange((_event,next)=>notify(next));
  const {data,error}=await client.auth.getSession();
  if(error) throw error;
  notify(data?.session||null);
  // Refresh language labels when the user changes the UI language.
  new MutationObserver(()=>{for(const el of statusEls)el.textContent=session?tr().signOut:tr().signIn;}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  onChange(Boolean(session));
}

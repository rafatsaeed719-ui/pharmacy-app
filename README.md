# برنامج الصيدلية - تشغيل وإعداد

## الملفات
- `index.html` الواجهة
- `style.css` الشكل (سماوي وسحاب)
- `app.js` المنطق كله (دخول، صيدلياتي، شركات، أصناف، فواتير، رسوم)
- `firebase-config.js` إعدادات مشروعك
- `firestore.rules` قواعد الأمان (تتنسخ في Firebase Console)
- `manifest.json` و`sw.js` عشان يتثبت كتطبيق ويفتح بدون نت

## إعداد لمرة واحدة

### 1. حساب المالك
1. في Firebase Console: **Authentication > Users > Add user**
   - Email: `owner@pharmacy.app`
   - Password: كلمة سر قوية (6 حروف على الأقل)
2. انسخ **User UID** بتاع الحساب ده.
3. في **Firestore Database > Start collection**:
   - Collection ID: `users`
   - Document ID: الـUID اللي نسخته
   - Field: `role` (string) = `owner`
   - Field: `pid` (string) = سيبه فاضي أو اكتب `none`

### 2. قواعد الأمان
من **Firestore Database > Rules**، امسح الموجود والصق محتوى `firestore.rules`، واضغط **Publish**.

### 3. النشر على GitHub Pages
1. من حسابك `rafatsaeed719-ui` اعمل Repository جديد اسمه `pharmacy-app` وخليه Public.
2. ارفع كل الملفات اللي فوق (من غير مجلد) واعمل Commit.
3. من **Settings > Pages** اختار Branch = `main` و`/root`.
4. الموقع هيبقى على: `https://rafatsaeed719-ui.github.io/pharmacy-app/`

### 4. تثبيته كتطبيق
- على الموبايل: Chrome > قائمة النقاط > **Add to Home screen** (أو Install app).
- على اللابتوب: Chrome/Edge > أيقونة التثبيت في شريط العنوان.

## إضافة صيدلية
من ركن **صيدلياتي** (بعد ما تدخل بحساب المالك): اكتب الكود وكلمة السر والاسم، واضغط إضافة. الصيدلية تدخل بالكود وكلمة السر دول.

## ملاحظات مهمة
- الكود بيتحول تلقائي لإيميل داخلي (`الكود@pharmacy.app`)، فالكود لازم يكون حروف وأرقام إنجليزي بس.
- لو فتحت الموقع من غير ما تنشر الـRules، هتلاقي رفض في القراءة والكتابة.
- رقم الفاتورة بيتحسب من آخر فاتورة موجودة، فلو صيدليتين بيبيعوا في نفس اللحظة ممكن يتكرر رقم. هنحسنها لو احتجناها.
- الطباعة من المتصفح (Ctrl+P) وهتتحسن في المرحلة الجاية.
- الكود ده اتكتب بدون ما يتجرب على الموبايل أو الكمبيوتر، فلو ظهر خطأ ابعتلي رسالته.

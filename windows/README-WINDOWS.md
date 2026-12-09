# Personel26 — Windows kurulumu

Kurulu sürüm numarası panelde **Ayarlar → Hakkında** bölümünde görünür; tek kaynak
proje kökündeki `package.json` dosyasıdır.

## Son kullanıcı

Node.js ve PostgreSQL ayrıca kurulmaz: paket kendi Windows x64 çalıştırıcılarını içerir. Kurulum kullanıcı klasörüne yapılır ve yönetici yetkisi gerektirmez.

- **Personel26.exe**: StockManager ile aynı Electron masaüstü kabuğu. Çift tıklandığında veritabanını ilk kullanımda kurar, veri silmeyen şema güncellemelerini uygular, sunucuyu gizli olarak başlatır ve paneli kendi Electron penceresinde açar. Adres çubuğu, sekme ve `localhost` adresi görünmez; **Alt+Enter** veya **F11** tam ekranı açar/kapatır, **Esc** çıkar. `--stop`, `--backup`, `--start-only`, `--desktop-test` ve `--quiet` seçeneklerini destekler. `--browser` yalnızca sorun giderme içindir.
- **Personel26.exe --stop**: yalnızca paketin PID dosyasındaki, yolu doğrulanmış Node sürecini ve kendi PostgreSQL kümesini kapatır; diğer Node uygulamalarına dokunmaz. Kapanış SQL yedeğini alır.
- **Personel26.exe --backup**: kurulum klasöründeki `backups` dizinine yerel PostgreSQL SQL yedeği oluşturur ve dosyayı Explorer’da gösterir.
- **Personel26-Baslat.bat / -Durdur.bat / -Yedekle.bat**: yalnızca otomasyon ve geriye dönük uyumluluk içindir; kurulum kısayolları artık bunları kullanmaz.
- Panelde **Yedekleme**: yedek klasörü yolu, elle yedek, klasörü açma, listeden SQL geri yükleme; **Ayarlar → Yedekleme & Veritabanı** bölümünde ayrıca JSON yedeği, SQL dışa aktarma, doğrulanmış dosyadan geri yükleme ve şema güncelleme. **Başka bilgisayardan yedek taşıma** kartı, JSON dosyasını önizler ve yazılı `GERİ YÜKLE` onayıyla personel, fotoğraf, servis, şablon, nöbet ve puantaj verilerini geri getirir.
- Program **Durdur** kısayoluyla kapatılırken son bir SQL yedeği otomatik alınır. Panel açıkken sekme kapatılırsa da 15 dakikada en fazla bir kapanış yedeği istenir.
- Yedekler bugün dahil son **7 gün** saklanır; daha eski `personel26-*.sql` dosyaları yedek alınırken temizlenir.

Adres: `http://127.0.0.1:3210`. PostgreSQL yalnızca `127.0.0.1:5433` üzerinde dinler. İlk kurulumda rastgele veritabanı parolası üretilir ve mevcut kullanıcıya özel izinlerle `data/connection.json` içinde saklanır. Bu dosyayı paylaşmayın.

## SQL şema ile veri yedeği farklıdır

- `schema.sql`: boş veritabanının ilk kurulumu; tabloları oluşturur, kullanıcı verisi içermez. Boş veritabanında bir kez uygulanır.
- `schema-update.sql`: mevcut verileri koruyarak yeni sütunları ve tabloları ekler. Tekrar çalıştırılabilir. Her başlatmada uygulanır.
- Panelden indirilen veri SQL'i: uyumlu şema üzerine uygulama verilerini geri koyar. Önce yedek alır, uygulamayı kapatır ve yalnızca güvenilir dosyaları kullanırsınız.
- `Personel26.exe --backup` (veya paneldeki **Şimdi Yedek Al**) ile alınan SQL: `pg_dump --clean --if-exists` çıktısı; şema ve verileri içerir. Yerel PostgreSQL aracına geri verilebilir.

SQL geri yükleme (uygulama klasöründe PowerShell; paneldeki **Geri yükle** düğmesi de aynı akışı kullanır):

`powershell -NoProfile -ExecutionPolicy Bypass -File .\Personel26-Yonet.ps1 -Action Restore -BackupFile "D:\Yedek\personel26.sql"`

Önce otomatik güvenlik yedeği alınır. SQL tek transaction ile çalıştırılır; başarısız olursa mevcut veriler korunur. Geri yükleme sonrasında şema güncellemesi tekrar uygulanır. Panel, yalnızca `backups` klasöründeki doğrulanmış SQL dosyalarını listeler; rastgele dosya yolu veya dış URL kabul etmez.

## Güncelleme

Kurulum ve taşınabilir pakette güncellemeler uygulamanın içinden yapılır:
**Ayarlar → Hakkında & Güncelleme → Güncellemeleri denetle**.

- Yeni sürüm veya hata düzeltmesi varsa notlar gösterilir; ara sürümler atlanarak
doğrudan en son sürüme geçilir.
- Paket HTTPS üzerinden indirilir ve `update.json` içindeki SHA-256 özetiyle doğrulanır.
- Dosyalar değişmeden önce SQL güvenlik yedeği kurulum klasöründeki `backups` dizinine alınır.
- Uygulama yeniden başlatılır, sağlık kontrolü yapılır; başarısız olursa önceki sürüm
ve veriler geri yüklenir. Ayrıntılı günlük: `data/updates/update.log`.

Güncelleme için internet bağlantısı gerekir. Verileriniz `data` klasöründe kalır ve
güncelleme sırasında silinmez; yine de harici disk yedeği önerilir.

İnternet olmadan güncellemek için yeni taşınabilir klasörü elle uygulayabilirsiniz
(önce `data` klasörünü yedekleyin):

`powershell -NoProfile -ExecutionPolicy Bypass -File .\Personel26-Yonet.ps1 -Action Update -PackagePath "D:\YeniSurum\Personel26-Portable"`

Bu akış SQL güvenlik yedeği alır, yalnızca uygulamayı değiştirir ve sağlık kontrolü
yapar. Başlatma başarısızsa eski uygulama klasörü geri alınır. Güncelleme PostgreSQL
ana sürümünü değiştirmez; 16→17 gibi geçişler ayrıca `pg_upgrade` / yedekten taşıma
ile planlanmalıdır. Kaldırma sırasında `data` klasörü otomatik silinmez.

Yeni sürüm yayınlama adımları: depo kökündeki **[GUNCELLEME.md](../GUNCELLEME.md)**.

## Paket üretimi

Geliştirici makinesinde Node.js 24+ gerekir. Son kullanıcıda gerekmez.

`powershell -ExecutionPolicy Bypass -File windows\paket-olustur.ps1`

Paketleyici tip üretimi, TypeScript ve üretim derlemesini kontrol eder; gömülü Node.js 24.23.0 ve PostgreSQL 16.13-1 x64 dosyalarını indirir. Node arşivi resmi SHA-256 ile doğrulanır. Runtime yükseltmeleri yalnızca tam kurulum/yeniden kurulum ile yapılır; uygulama içi güncelleme `node/` ve `pgsql/` klasörlerine dokunmaz. Electron dağıtımı `node_modules/electron/dist` içinden pakete kopyalanır; `Personel26.exe` olarak adlandırılır ve rcedit ile uygulama ikonu/sürüm bilgisi yazılır. `resources/app` altında kendi `main.cjs` kabuğumuz bulunur. Geliştirme `.env` dosyaları çıkarılır. `manifest.json` sürüm, Electron ve arşiv hashlerini içerir. Ardından Inno Setup 6 ile `windows/installer.iss` derlenir.

## Otomatik Windows testleri

`.github/workflows/windows-test.yml` main push, pull request ve elle tetikleme için hazırdır. Ayrı paketleme job'u çalışır; Windows 2022 ve 2025 job'larında **setup-node yoktur**. PATH yalnızca Windows sistem klasörleri ile sınırlandırılır, kurulu PostgreSQL servisleri durdurulur. Çalışan Node/PostgreSQL'in paket içinden geldiği doğrulanır.

Test senaryoları: sessiz kurulum, `backups` dizini, Electron kabuğu ve `resources/app`, gömülü pencerenin gerçekten açılması, ilk açılış, gerçek veritabanı sağlık kontrolü, şema sürümü, personel/servis ekleme sonrası otomatik SQL yedeği, SQL yedek/geri yükleme, kapanışta otomatik yedek, başka Node süreçlerinin korunması, kapatma, yeniden açma, veri koruyan uygulama güncellemesi, üzerine yeniden kurulum ve **uçtan uca otomatik güncelleme**. Son senaryoda eski sürüm kurulu kalır; yerel bir güncelleme beslemesi sonraki sürümü sunar. Panel açılınca yeni sürümü kendi indirir, SHA-256 ile doğrular, SQL yedeği alır, yeniden başlar ve verilerin korunduğu doğrulanır. Bu senaryo için paketleme işi sürüm numarası bir artırılmış ikinci bir paket üretir. Raporlar ve loglar Actions artifact'ine yazılır; parola dosyası ve SQL yedeği yüklenmez.

**Durum:** Bu geliştirme ortamı Linux'tur. Windows job'ları burada çalıştırılmadı ve başarılı oldukları iddia edilmez. Değişiklikleri GitHub'a gönderdikten sonra gerçek Actions sonuçlarını inceleyin. GitHub-hosted runner tam temiz son kullanıcı Windows'u değildir; PATH izolasyonu sistem araçlarına bağımlılığı test eder. Son dağıtım onayı için temiz Windows 10/11 sanal veya fiziksel makinede standart kullanıcı, Visual C++ çalışma zamanı, antivirüs/SmartScreen, çevrimdışı başlatma ve port çakışması kontrollerini ayrıca yapın.

## Veri güvenliği

Yerel diskteki yedek fiziksel arızaya karşı yeterli değildir: harici disk yedeği tutun. Mevcut panelde kullanıcı girişi/rol kontrolü yoktur. Yerel ağ veya internet erişimi vermeden önce kimlik doğrulama, yetkilendirme ve TLS eklenmelidir. GitHub Pages sürümü verileri sadece o tarayıcının IndexedDB alanında tutar; kurumun ortak çok kullanıcılı veritabanı yerine geçmez.

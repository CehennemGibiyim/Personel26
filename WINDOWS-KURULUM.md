# Personel26 — Windows Kurulum Paketi

Bu belge, sistemi **Windows bilgisayarda kurulum veya USB/taşınabilir klasör** olarak çalıştırmak içindir.

Ayrıntılı adımlar, SSS ve klasör yapısı:
**[windows/README-WINDOWS.md](windows/README-WINDOWS.md)**

## Kısa özet

| Paket | Dosya | Kullanım |
| --- | --- | --- |
| Taşınabilir (önerilen) | `windows/paket-olustur.ps1` → `Personel26-Portable\` | Klasörü kopyala, ikonlu `Personel26.exe` dosyasına çift tıkla. Kurulum gerekmez. |
| Kurulum (.exe) | `windows/kurulum-olustur.ps1` (Inno Setup) → `Personel26-Kurulum.exe` | Klasik İleri–İleri–Bitir kurulumu, masaüstü kısayolu |
| Güncelleme | Panel → **Ayarlar → Hakkında & Güncelleme** | Yeni sürüm/hata düzeltmelerini denetler, otomatik kurar. |

## Taşınabilir paketi üretmek (geliştirici PC)

Windows’ta Node.js kurulu olmalı. Proje klasöründe:

```powershell
powershell -ExecutionPolicy Bypass -File windows\paket-olustur.ps1
```

Çıktı:

- `Personel26-Portable\` — USB’ye kopyalanabilir klasör
- `Personel26-Portable.zip` — arşiv

Hedef PC’de **`Personel26.exe`** dosyasına çift tıklayın. Kısa bir “Personel26 başlatılıyor” penceresinden sonra panel, StockManager ile aynı **Electron masaüstü penceresinde** açılır. Adres çubuğu, sekme ve `localhost` adresi görünmez; **Alt+Enter** veya **F11** ile tam ekran açılıp kapanır, **Esc** tam ekrandan çıkarır. Terminal penceresi görünmez. Durdurmak için aynı klasördeki `Personel26.exe --stop` (kurulumda Başlat menüsündeki **Personel26 — Durdur**) kullanılır; pencereyi kapatmak da kapanış yedeğini alıp uygulamayı durdurur.

Verileriniz `data\` klasöründedir; SQL yedekleri varsayılan olarak kurulum klasöründeki `backups\` dizininde toplanır (son 7 gün saklanır). **Ayarlar → Yedekleme & Veritabanı → SQL yedek klasörü → Klasörü değiştir** ile farklı bir disk veya ağ klasörü seçebilirsiniz; seçim `data\backup-folder.json` dosyasında saklanır ve tüm yedekler (elle, otomatik, kapanış, güvenlik) oraya yazılır. **Varsayılana döndür** düğmesi kurulum klasöründeki `backups` dizinine geri alır. Durdurma sırasında son bir yedek otomatik alınır. Paneldeki **Yedekleme** sayfasında klasör yolu gösterilir; listedeki bir SQL dosyasını **Geri yükle** ile tek tıkla döndürebilirsiniz (önce güvenlik yedeği alınır). Tüm kurulumu taşımak için `data\` ve `backups\` klasörlerini birlikte kopyalayın.

### Excel ve açılış hızı (15. tur)

Panelin Excel/CSV üretimi ve ilk açılışı gerçekçi ölçekte yeniden yazıldı:
dışa aktarma artık her hücre için tüm listeyi taramıyor, nöbet göçü satır satır
değil toplu çalışıyor. Doğrudan fark edeceğiniz iki nokta:

- **Büyük aylarda dışa aktarma hızlı.** Aynı dosyalar üretiliyor (çıktı
  bayt bayt doğrulandı), yalnızca bekleme süresi kısaldı.
- **Eski bir kurulumu yeni sürümle açtığınızda ilk açılış kısa sürer.**
  Nöbet saatlerinin yeniden hesabı 78.000 satırda ~1,5 saat yerine ~2 saniye
  içinde bitiyor; panel açılmadan bekleyen bir istek zaman aşımına düşerse
  göç yarım kalır ve sonraki açılışta tekrar denenirdi — artık öyle bir
  gereksinim yok.

### Sürüm yükseltme: şema kendiliğinden güncellenir

Bu sürümle panonun sıcak sorguları **20 yeni performans indeksi** kullanıyor.
Bunları uygulamak için bir şey yapmanıza gerek yok: `Personel26.exe` paneli
**açarken** eksik indeksleri kendiliğinden kurar (`schema_versions` tablosuna bir
işaret düşer, sonraki açılışlarda DDL tekrarlanmaz). Eski `data\` klasörünü
olduğu gibi yeni sürümle açmanız yeterlidir — **veri silinmez**, yalnızca
`CREATE INDEX IF NOT EXISTS` çalışır. İndeks kurulurken ilk açılış bir iki saniye
uzun sürebilir; sonraki açılışlar normaldir.

Ayarlar → **Yedekleme & Veritabanı → Şemayı güncelle** aynı işi elle yapar ve
öncesinde güvenlik yedeği alır; güvence başarısız olursa (ör. disk dolu) panel
yine açılır ve ekranda hiçbir hata çıkmaz.

## Antivirüs ve güvenlik yazılımları

1.6.1 sürümünden itibaren SQL yedekleri `Personel26-Yonet.ps1` betiğiyle değil, paketteki `pg_dump.exe` doğrudan çalıştırılarak alınır. Böylece antivirüs programlarının sık engellediği `powershell.exe -ExecutionPolicy Bypass` zinciri yedekleme yolundan çıkarılmıştır. Yedek, panelden seçilen klasöre (varsayılan: kurulum klasöründeki `backups`) yazılır.

### Harici kopya (yedekleri başka diske almak)

Yedekler varsayılan olarak kurulum klasöründedir — yani **veritabanıyla aynı diskte**.
Disk arızasında ikisi birlikte gider. **Ayarlar → Yedekleme & Veritabanı →
Harici kopya** bölümünden bir USB disk, harici SSD veya ağ paylaşımı klasörü
seçin (ör. `E:\Personel26-Yedekler`, `\\sunucu\paylasim\yedek`):

- Yalnız **tam yol** kabul edilir; klasör yoksa oluşturulur ve yazma izni anında
  denenir. Hedef, yedek klasörünün kendisi olamaz.
- Panelden indirilen JSON yedekleriyle aynı biçimde `json\` alt klasörüne,
  tamamlanmış SQL yedekleri `sql\` alt klasörüne kopyalanır. **Kesik yazılmış**
  SQL dosyaları kopyalanmaz ve listede `EKSIK YAZILMIŞ` rozetiyle görünür.
- Her kopya yazıldıktan sonra yeniden okunur ve **SHA-256** sağlama toplamı
  kaynakla karşılaştırılır; eşleşmeyen dosya ekranda "başarısız" olarak listelenir.
- Hedef diski çıkardığınızda kart "klasör şu an açık değil" uyarısı verir;
  hedefi kaldırmak kopyaları **silmez**. Kopyalama elle yapılır
  (**Şimdi kopyala**), otomatik zamanlayıcı bilinçli olarak yoktur.

Antivirüs yedek dosyasını yine de engellerse, antivirüsün izin/istisna listesine **Personel26 kurulum klasörünü** ve `backups` dizinini ekleyin. Windows Güvenlik → **Fidye yazılımı koruması** → **Klasör erişimi denetimi** açıksa Personel26'ya izin verin. Engellenen dosya karantinaya alındıysa geri yükleyip istisna ekledikten sonra **Yedekleme → Şimdi yedek al** ile yeniden deneyin; güvenlik yazılımını tamamen kapatmanız gerekmez.

## Kurulum dosyasını (.exe) üretmek

Inno Setup 6 kurulu olmalı. Taşınabilir paket henüz yoksa betik onu da üretir:

```powershell
powershell -ExecutionPolicy Bypass -File windows\kurulum-olustur.ps1
```

Çıktı: `windows\Personel26-Kurulum.exe`. Sürüm numarası `package.json` dosyasından
okunur; ayrıca bir yerde güncellemeniz gerekmez.

## Güncellemeler

Windows kurulumunda güncellemeler uygulamanın içinden yapılır: **Ayarlar → Hakkında &
Güncelleme → Güncellemeleri denetle**. Yeni sürüm varsa (ara sürümler atlanarak) tek
tıkla kurulur; önce SQL güvenlik yedeği alınır, sorun çıkarsa önceki sürüme dönülür.
Ayrıntılar ve yeni sürüm yayınlama adımları: **[GUNCELLEME.md](GUNCELLEME.md)**.

### 1.8.0 ve 1.8.1 kullananlar

Bu iki sürüm kendi kendine güncellenemez. Kurulum dosyasını **bir kez elle**
çalıştırmanız gerekir:

1. Panelde **Ayarlar → Hakkında & Güncelleme** bölümünü açın.
2. **Windows kurulum paketi** bağlantısına tıklayın.
3. İndirilen `Personel26-Kurulum.exe` dosyasını çalıştırın.

Kurulum var olan `data/` klasörünü korur; personel ve ayarlar silinmez. Bu tek
adımdan sonra güncellemeler yine kendi kendine kurulur.

## GitHub’dan web sitesi olarak yayınlama

- **GitHub Pages** → arayüzün tanıtım sayfası (hazır iş akışı: `.github/workflows/pages.yml`)
- **Vercel + Neon** → canlı, veritabanlı tam sistem (ücretsiz katman)

Adım adım anlatım: **[WEB-YAYINLAMA.md](WEB-YAYINLAMA.md)**

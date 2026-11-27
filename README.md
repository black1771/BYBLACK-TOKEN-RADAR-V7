# BYBLACK Token Radar V7 Final Elite

[![Make.fun yarışı](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Make.fun sıralaması](https://make.fun/badge/token-radar-01/black1771/BYBLACK-TOKEN-RADAR-V7/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Make.fun ödülü](https://make.fun/badge/token-radar-01/black1771/BYBLACK-TOKEN-RADAR-V7/reward.svg)](https://make.fun/bounty/token-radar-01)

V7, Make.fun `token-radar-01` kitindeki DefiLlama snapshot'ını kullanarak koşullu token lansman değerlerini sıralar. Node.js 22.18 veya üzeri yeterlidir.

Final Elite, 758 kayıt için aday kararlarını, 195 farm araştırma planını ve iki protokollü çevrimdışı senaryo karşılaştırmasını sunar. Çalıştırma ve doğrulama ayrıntıları [Final Elite kılavuzunda](FINAL-ELITE.md).

## Yerel çalıştırma

```sh
node main.ts --input .makefun-kit/token-radar-01-kit/input --output .runs/v7-preview --preview
node main.ts --input .makefun-kit/token-radar-01-kit/input --output .runs/v7-package
node v7/validation.test.ts
```

Kit farklı bir dizine çıkarıldıysa `--input` değerini değiştir. Önizleme dashboard ve board üretir. Paket çalıştırması ayrıca üç ekran görüntüsü ve resmî kit modülüyle oluşturulan dossier içerir. Dashboard, çıktı dizinindeki `dashboard/index.html` açılarak çevrimdışı kullanılabilir. Repodaki ekran görüntüleri resmî snapshot ile alınmıştır.

## Model karşılaştırması

V7, `anchored/` içindeki referansın aday kümesini kullanır ve Final Elite farm planlarını ayrı üretir. Referans modeline karşı piyasa medyan çarpanı, kategori etkili sağlam log–log TVL regresyonu ve bu regresyonun sınırlandırılmış momentum ve yaş çarpanlı varyantları denenir. Referans, yeterli emsal grubu olmadığında veya alternatif model medyan mutlak log hatasını %5'ten fazla azaltmadığında seçilir.

Bilinen ortak CoinGecko kimlikleri ve sürüm sonekleri beş katlı doğrulamada gruplu tutulur. İç katlar model seçimi ve aralık tahmini için kullanılır. Dış katlar seçim yöntemini ve aralık kapsamasını ölçer. Ölçülen sonuç güncel canlı emsal piyasa değeridir. Lansman tarihine ait sonuç etiketleri mevcut değildir. Dashboard işlem hacmi, derinlik ve gerçekleşen volatilite için veri bulunmadığını gösterir.

`anchored/` kaynakları salt okunur referans olarak korunur. Bunların bildirilen V6 başvurusuyla eşleşmesi doğrulanmamıştır. Referans CLI'sini çalıştırmak için `anchored/` dizininin ayrı bir kopyasına `vendor/makefun-board.ts` ekle ve aynı snapshot ile `--preview` çalıştır.

Resmî `grade-local` komutu bu yarışmanın sunucuda tutulan puanlayıcısı ve referans verileri sebebiyle yerel puan vermez. Yerel emsal hatası ve dosya kontrolleri Dev Score ve galibiyet hesabından bağımsızdır.

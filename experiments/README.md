# V7 ikinci aşama deneyleri

`experiment/v7-stage2` dalındaki gözlem kodu, iç model seçimi ve dış değerlendirme algoritmasını değiştirmeden dış gruplardaki emsal hatalarını kaydeder. Üretim referansı `main` dalındaki `85c5310` commit’idir.

```sh
node experiments/stage2.ts .makefun-kit/token-radar-01-kit/input/snapshot.json > .runs/stage2/stress.json
```

Kategori tablosu medyan mutlak log hatasını, işaretli log hatasını ve aralık kapsamını dış katlarda ölçer. İşaretli hata `ln(gözlenen / tahmin)` olarak hesaplanır. Özellikle az sayıda emsali olan kategorilerde sonuçlar betimleyicidir. Hedef, aynı tarihteki canlı emsal piyasa değeridir.

Stres senaryoları her değişimde model seçimi dahil tüm V7 akışını yeniden çalıştırır. Piyasa değeri ve TVL uç değerleri yalnızca canlı emsallere uygulanır. Yaş ve momentum eksikliği senaryolarında girdi ilgili tüm satırlardan kaldırılır. Her senaryoda aday evreninin aynı kaldığı ve board doğrulamasının geçtiği kontrol edilir. Spearman katsayısı, ilk 10 örtüşmesi ve sıra kaymaları bozulmamış V7’ye göre hesaplanır.

## Üçüncü aşama

```sh
node experiments/stage3.ts .makefun-kit/token-radar-01-kit/input/snapshot.json > .runs/stage3/experiment.json
```

Sabit V7 formülü, TVL kaldıraç ağırlığı, TVL yakınlığına göre kategori emsali ağırlığı, daha güçlü kategori küçültmesi ve çiftler arası medyan eğimle karşılaştırılır. Lending ve Canonical Bridge ikinci aşama çıktılarından seçildi. Bu nedenle aynı snapshot üzerindeki dış kat sonuçları keşif amaçlıdır. Dış katlardaki emsaller kendi katlarının eğitimine, ölçek tahminine ve aralık kalibrasyonuna girmez.

Kalibrasyon, eğitim emsallerinin iç çapraz doğrulama artıklarından kategori ölçeğini ve yüzde 80 hedefi için sonlu örneklem sıra istatistiğini çıkarır. Kapsama, ortalama log genişliği ve aralık skoru dış katlarda ölçülür. Çapraz doğrulanmış bu yordamın sonlu örneklem kapsam garantisi varsayılmaz. İki stres testinde model formülü sabit tutularak yeniden fit edilir, böylece aday seçiminin etkisi karşılaştırmaya karışmaz.

## Dördüncü aşama

```sh
node experiments/stage4.ts .makefun-kit/token-radar-01-kit/input/snapshot.json
node --test v7/*.test.ts
node v7/package-check.ts .makefun-kit/token-radar-01-kit/input/snapshot.json .runs/stage4/package
```

Lending ve Canonical Bridge adayları, V7’nin log-tahminine iç kat artıklarından kısmi havuzlanmış kategori düzeltmesi ekler. İkinci ve üçüncü aday, sırasıyla TVL eğimini ve ortak zincirli emsalleri dikkate alır. Nihai düzeltme en çok 2× veya ½× olabilir. Bağımsız değerlendirmede her dış katın adayı kendi iç katlarından seçilir. Aynı snapshot önceki deneylerde de kullanıldığından, bu dış katlar yeni ve bağımsız bir veri kaynağı oluşturmaz.

## Çıktıları yorumlama

Stage 2 ve 3 komutları JSON raporunu standart çıktıya yazar; örneklerdeki yönlendirme bu raporu `.runs/` altında saklar. Stage 2, dış kat hatalarını ve beş girdi stresini; Stage 3, beş sağlam model varyantını ve iki sıra kararlılığı stresini raporlar. Stage 4 kategori değerlendirmesini standart çıktıya yazar. Bu stresler snapshot üzerinde oluşturulan karşı-olgusal girdilerdir; yeni gözlem veya yarışma sonucu değildir. Raporları karşılaştırırken aynı snapshot dosyasını kullan.

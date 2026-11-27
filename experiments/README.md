# V7 ikinci aşama deneyleri

`experiment/v7-stage2` dalındaki gözlem kodu, iç model seçimi ve dış değerlendirme algoritmasını değiştirmeden dış gruplardaki emsal hatalarını kaydeder. Üretim referansı `main` dalındaki `85c5310` commit’idir.

```sh
node experiments/stage2.ts .makefun-kit/token-radar-01-kit/input/snapshot.json > .runs/stage2/stress.json
```

Kategori tablosu medyan mutlak log hatasını, işaretli log hatasını ve aralık kapsamını dış katlarda ölçer. İşaretli hata `ln(gözlenen / tahmin)` olarak hesaplanır. Özellikle az sayıda emsali olan kategorilerde sonuçlar betimleyicidir. Hedef, aynı tarihteki canlı emsal piyasa değeridir.

Stres senaryoları her değişimde model seçimi dahil tüm V7 akışını yeniden çalıştırır. Piyasa değeri ve TVL uç değerleri yalnızca canlı emsallere uygulanır. Yaş ve momentum eksikliği senaryolarında girdi ilgili tüm satırlardan kaldırılır. Her senaryoda aday evreninin aynı kaldığı ve board doğrulamasının geçtiği kontrol edilir. Spearman katsayısı, ilk 10 örtüşmesi ve sıra kaymaları bozulmamış V7’ye göre hesaplanır.

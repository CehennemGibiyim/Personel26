/**
 * Arka sayfa kaydırma kilidi. Pencere/modal açıkken gövde bulunduğu yerde
 * sabitlenir: tekerlek, boşluk tuşu, PageDown ve dokunma kaydırması arkadaki
 * sayfayı kaydırmaz. Pencere kapanınca kaydırma eski konumundan sürer.
 *
 * Üst üste açılan pencereler için sayaç tutulur; yalnızca son pencere
 * kapanınca kilit açılır.
 */
type SavedStyle = {
  position: string;
  top: string;
  left: string;
  right: string;
  paddingRight: string;
  overflow: string;
};

let depth = 0;
let savedScrollY = 0;
let savedStyle: SavedStyle | null = null;

export function lockBodyScroll() {
  if (depth++ > 0) return;
  const body = document.body;
  savedScrollY = window.scrollY;
  savedStyle = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    right: body.style.right,
    paddingRight: body.style.paddingRight,
    overflow: body.style.overflow,
  };
  // Kaydırma çubuğu gizlenince içerik yana kaymasın diye genişliği eklenir.
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  body.style.position = "fixed";
  body.style.top = `-${savedScrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.overflow = "hidden";
  if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
  body.dataset.scrollLocked = "true";
}

export function unlockBodyScroll() {
  if (depth === 0) return;
  if (--depth > 0) return;
  const body = document.body;
  if (savedStyle) {
    body.style.position = savedStyle.position;
    body.style.top = savedStyle.top;
    body.style.left = savedStyle.left;
    body.style.right = savedStyle.right;
    body.style.paddingRight = savedStyle.paddingRight;
    body.style.overflow = savedStyle.overflow;
    savedStyle = null;
  }
  delete body.dataset.scrollLocked;
  window.scrollTo(0, savedScrollY);
}

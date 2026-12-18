<?php

namespace App\Modules\Gbp\Services;

/**
 * Renders a generated business microsite as a complete, single-file HTML
 * landing page. Every business gets the SAME premium template (sticky header →
 * hero → trust bar → about → services → why-us → work → process → testimonials →
 * lead form → FAQs → contact → footer → floating WhatsApp/Call buttons), filled
 * with that business's own Google Business Profile data. The "Get a Free Audit"
 * form posts to /site/{slug}/lead, which emails the business owner.
 */
class BusinessSiteRenderer
{
    /** @var array<int,string> */
    private const SERVICE_ICONS = ['📣', '📱', '🎯', '🔍', '✍️', '🎨', '✉️', '📊', '💡', '🛠️', '🚀', '⭐'];

    public function render(array $d, ?string $slug = null): string
    {
        $name = $this->e($d['name'] ?? 'Business');
        $category = $this->e($d['category'] ?? '');
        $address = $this->e($d['address'] ?? '');
        $phone = (string) ($d['phone'] ?? '');
        $website = (string) ($d['website'] ?? '');
        $rating = (float) ($d['rating'] ?? 0);
        $reviewCount = (int) ($d['review_count'] ?? 0);
        $verified = ! empty($d['is_verified']);
        $mapsUrl = $this->e($d['maps_url'] ?? '#');
        $initial = mb_strtoupper(mb_substr((string) ($d['name'] ?? 'B'), 0, 1));

        $tagline = $this->e($d['tagline'] ?? '');
        $about = trim((string) ($d['about'] ?? ''));
        $services = array_values(array_filter(array_map('strval', (array) ($d['services'] ?? []))));
        $whatsapp = preg_replace('/\D+/', '', (string) ($d['whatsapp'] ?? $phone));
        $hours = array_values(array_filter((array) ($d['hours'] ?? [])));
        $mapEmbed = $this->e((string) ($d['map_embed'] ?? ''));
        $city = $this->cityFromAddress((string) ($d['address'] ?? ''));

        $slugSafe = $this->e($slug ?? ($d['slug'] ?? ''));
        $leadUrl = '/site/' . $slugSafe . '/lead';

        $pageTitle = trim("{$name} — {$category}", ' —');
        // Build the meta description from RAW values ($name/$category are already
        // HTML-escaped above) and escape once, so entities aren't double-encoded.
        $rawName = (string) ($d['name'] ?? '');
        $rawCategory = (string) ($d['category'] ?? '');
        $metaDesc = $this->e(trim($rawName . ($rawCategory !== '' ? " — {$rawCategory}" : '') . '. ' . mb_substr(strip_tags($about), 0, 140)));

        // CTAs used across the page.
        $waHref = $whatsapp !== '' ? 'https://wa.me/' . $this->e($whatsapp) : '';
        $telHref = $this->telHref($phone);

        return <<<HTML
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{$pageTitle}</title>
<meta name="description" content="{$metaDesc}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  :root{
    --grad:linear-gradient(120deg,#2b2fb5 0%,#4b35d6 45%,#7c3aed 100%);
    --grad-soft:linear-gradient(120deg,#eef0ff,#f6f0ff);
    --purple:#6d28d9;--blue:#2b2fb5;--ink:#141a2e;--muted:#5b6577;
    --line:#e9ecf7;--bg:#f6f7fe;--card:#fff;
  }
  *{box-sizing:border-box;} html,body{margin:0;padding:0;scroll-behavior:smooth;}
  body{font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased;line-height:1.55;}
  a{color:inherit;}
  .wrap{max-width:1080px;margin:0 auto;padding:0 20px;}
  .btn{display:inline-flex;align-items:center;gap:7px;padding:12px 22px;border-radius:12px;font-weight:700;font-size:14px;text-decoration:none;white-space:nowrap;border:none;cursor:pointer;}
  .btn-grad{background:var(--grad);color:#fff;box-shadow:0 10px 24px rgba(76,53,214,.3);}
  .btn-wa{background:#25d366;color:#fff;box-shadow:0 10px 22px rgba(37,211,102,.3);}
  .btn-ghost{background:#fff;color:var(--blue);border:1.5px solid #d7dcfb;}
  .btn-light{background:rgba(255,255,255,.14);color:#fff;border:1px solid rgba(255,255,255,.34);}
  .sec-title{font-size:12.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--purple);text-align:center;}
  .sec-title.left{text-align:left;}
  h2{font-size:28px;font-weight:800;letter-spacing:-.01em;text-align:center;margin:6px 0 10px;}
  h2.left{text-align:left;}
  .lead{color:var(--muted);text-align:center;max-width:620px;margin:0 auto 26px;font-size:15px;}
  section{padding:52px 0;}

  /* Header */
  header.nav{position:sticky;top:0;z-index:50;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);}
  .nav-in{display:flex;align-items:center;gap:16px;height:64px;}
  .brand{display:flex;align-items:center;gap:10px;font-weight:800;}
  .brand .logo{width:38px;height:38px;border-radius:10px;background:var(--grad);color:#fff;display:grid;place-items:center;font-size:19px;font-weight:800;}
  .brand small{display:block;font-size:11px;color:var(--muted);font-weight:600;}
  .nav-links{display:flex;gap:22px;margin-left:auto;font-size:14px;font-weight:600;}
  .nav-links a{text-decoration:none;color:#2a3350;}
  .nav-links a:hover{color:var(--purple);}
  .nav .btn{padding:9px 16px;font-size:13px;}
  .menu-btn{display:none;margin-left:auto;background:none;border:none;font-size:24px;cursor:pointer;}

  /* Hero */
  .hero{background:var(--grad);color:#fff;position:relative;overflow:hidden;padding:56px 0 64px;}
  .hero::after{content:"";position:absolute;right:-120px;top:-120px;width:420px;height:420px;border-radius:50%;background:rgba(255,255,255,.08);}
  .hero-in{position:relative;z-index:2;display:grid;grid-template-columns:1.15fr .85fr;gap:30px;align-items:center;}
  .badge{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:4px 12px;border-radius:999px;font-size:12.5px;font-weight:700;margin-bottom:14px;}
  .hero h1{font-size:40px;font-weight:800;letter-spacing:-.02em;margin:0 0 12px;}
  .hero p.sub{font-size:16px;opacity:.94;max-width:520px;margin:0 0 18px;}
  .hero-rating{display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:16px;}
  .hero-rating .stars{color:#ffd566;letter-spacing:2px;font-size:18px;}
  .hero-cta{display:flex;gap:12px;flex-wrap:wrap;}
  .hero-art{position:relative;display:grid;place-items:center;min-height:240px;}
  .hero-card{position:absolute;background:#fff;color:var(--ink);border-radius:14px;padding:12px 16px;box-shadow:0 16px 40px rgba(10,15,40,.25);font-weight:700;font-size:13px;}
  .hero-card small{display:block;color:var(--muted);font-weight:600;font-size:11px;}
  .hero-ava{width:190px;height:190px;border-radius:30px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.28);display:grid;place-items:center;font-size:84px;font-weight:800;}

  /* Trust bar */
  .trust{background:#fff;margin:-34px auto 0;position:relative;z-index:5;border:1px solid var(--line);border-radius:18px;box-shadow:0 14px 40px rgba(20,26,46,.08);display:grid;grid-template-columns:repeat(4,1fr);max-width:1000px;}
  .trust .ti{padding:20px;text-align:center;border-right:1px solid var(--line);}
  .trust .ti:last-child{border-right:none;}
  .trust .ti b{display:block;font-size:22px;font-weight:800;color:var(--blue);}
  .trust .ti span{font-size:12.5px;color:var(--muted);font-weight:600;}

  /* Cards / grids */
  .grid{display:grid;gap:16px;}
  .about-grid{grid-template-columns:1fr 1fr;align-items:center;gap:28px;}
  .about-img{background:var(--grad-soft);border:1px solid var(--line);border-radius:18px;min-height:230px;display:grid;place-items:center;font-size:20px;font-weight:800;color:var(--purple);text-align:center;padding:20px;}
  .about-body p{color:#36414f;font-size:15px;margin:0 0 14px;}
  .checks{display:grid;gap:10px;margin-top:8px;}
  .check{display:flex;gap:9px;align-items:center;font-weight:600;font-size:14px;}
  .check .ic{color:#16a34a;font-weight:800;}
  .svc-grid{grid-template-columns:repeat(3,1fr);}
  .svc{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;}
  .svc .ic{font-size:26px;}
  .svc b{display:block;margin:10px 0 5px;font-size:15.5px;}
  .svc span{color:var(--muted);font-size:13.5px;}
  .why-grid{grid-template-columns:repeat(3,1fr);}
  .why{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;display:flex;gap:12px;align-items:flex-start;}
  .why .ic{font-size:22px;}
  .why b{font-size:14.5px;} .why span{display:block;color:var(--muted);font-size:13px;margin-top:3px;}
  .work-grid{grid-template-columns:repeat(3,1fr);}
  .work{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;}
  .work img{width:100%;height:160px;object-fit:cover;display:block;}
  .work .wk-b{padding:14px 16px;}
  .work .wk-b b{font-size:14.5px;} .work .wk-b span{display:block;color:var(--muted);font-size:13px;margin-top:4px;}
  .proc-grid{grid-template-columns:repeat(4,1fr);gap:14px;}
  .proc{text-align:center;}
  .proc .n{width:58px;height:58px;border-radius:50%;background:var(--grad-soft);color:var(--purple);display:grid;place-items:center;font-size:24px;font-weight:800;margin:0 auto 10px;border:1px solid #e3def9;}
  .proc b{font-size:14.5px;} .proc span{display:block;color:var(--muted);font-size:13px;margin-top:4px;}
  .reviews{grid-template-columns:repeat(3,1fr);}
  .rev{border:1px solid var(--line);border-radius:16px;padding:18px;background:var(--card);}
  .rev-top{display:flex;align-items:center;gap:10px;margin-bottom:8px;}
  .rev-av{width:38px;height:38px;border-radius:50%;background:var(--grad);color:#fff;display:grid;place-items:center;font-weight:800;}
  .rev-stars{color:#f59e0b;font-size:13px;letter-spacing:1px;}
  .rev p{margin:0;font-size:13.5px;color:#36414f;}

  /* Lead form */
  .lead-sec{background:var(--grad);color:#fff;}
  .lead-box{display:grid;grid-template-columns:1fr 1.1fr;gap:28px;align-items:center;}
  .lead-box h2{text-align:left;color:#fff;}
  .lead-form{background:#fff;border-radius:18px;padding:22px;box-shadow:0 18px 50px rgba(10,15,40,.22);}
  .lead-form .fld{margin-bottom:12px;}
  .lead-form label{display:block;font-size:12.5px;font-weight:700;color:#2a3350;margin-bottom:5px;}
  .lead-form input,.lead-form textarea{width:100%;padding:12px 13px;border:1.5px solid var(--line);border-radius:10px;font-size:14px;font-family:inherit;color:var(--ink);}
  .lead-form input:focus,.lead-form textarea:focus{outline:none;border-color:var(--purple);}
  .lead-note{font-size:12.5px;margin-top:8px;}
  .lead-ok{display:none;background:#e7f7ef;color:#0a7d47;border-radius:10px;padding:14px;font-weight:700;text-align:center;}

  /* FAQ */
  .faq{max-width:760px;margin:0 auto;}
  .faq-item{background:var(--card);border:1px solid var(--line);border-radius:12px;margin-bottom:10px;overflow:hidden;}
  .faq-q{width:100%;text-align:left;background:none;border:none;padding:16px 18px;font-size:14.5px;font-weight:700;cursor:pointer;display:flex;justify-content:space-between;gap:12px;color:var(--ink);}
  .faq-q .pm{color:var(--purple);font-size:20px;line-height:1;}
  .faq-a{max-height:0;overflow:hidden;transition:max-height .25s ease;color:#36414f;font-size:14px;}
  .faq-a div{padding:0 18px 16px;}
  .faq-item.open .faq-a{max-height:320px;}
  .faq-item.open .faq-q .pm{transform:rotate(45deg);}

  /* Contact */
  .contact-grid{grid-template-columns:1fr 1fr;gap:20px;align-items:start;}
  .contact-card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px;}
  .contact-row{display:flex;gap:10px;align-items:flex-start;margin-bottom:14px;font-size:14px;color:#36414f;}
  .contact-row:last-child{margin-bottom:0;} .contact-row .ic{font-size:17px;}
  .contact-row a{color:var(--blue);font-weight:600;text-decoration:none;word-break:break-word;}
  .hours-list{list-style:none;margin:6px 0 0;padding:0;}
  .hours-list li{display:flex;justify-content:space-between;gap:12px;font-size:13.5px;color:#36414f;padding:5px 0;border-bottom:1px dashed var(--line);}
  .hours-list li:last-child{border-bottom:none;}
  .map-embed{width:100%;height:280px;border:0;border-radius:16px;}

  /* Footer */
  footer{background:#0f152b;color:#aeb8cc;padding:34px 20px 24px;font-size:13.5px;}
  .foot-in{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:24px;max-width:1080px;margin:0 auto;}
  footer a{color:#dfe5f4;text-decoration:none;display:block;margin:6px 0;}
  footer a:hover{color:#fff;}
  .foot-brand{font-weight:800;color:#fff;font-size:16px;margin-bottom:6px;}
  .foot-h{font-weight:700;color:#fff;margin-bottom:8px;font-size:13.5px;}
  .foot-bottom{border-top:1px solid #222a44;margin-top:22px;padding-top:16px;text-align:center;color:#8a93ad;font-size:12.5px;}
  .foot-bottom a{display:inline;color:#cdd4e8;}

  /* Floating buttons */
  .float{position:fixed;right:18px;bottom:18px;z-index:80;display:flex;flex-direction:column;gap:12px;}
  .float a{width:54px;height:54px;border-radius:50%;display:grid;place-items:center;font-size:24px;color:#fff;text-decoration:none;box-shadow:0 10px 26px rgba(0,0,0,.25);}
  .float .fwa{background:#25d366;} .float .fcall{background:var(--blue);}

  @media(max-width:860px){
    .hero-in,.about-grid,.lead-box,.contact-grid{grid-template-columns:1fr;}
    .svc-grid,.why-grid,.work-grid,.reviews{grid-template-columns:1fr 1fr;}
    .proc-grid{grid-template-columns:1fr 1fr;}
    .trust{grid-template-columns:1fr 1fr;} .trust .ti:nth-child(2){border-right:none;}
    .nav-links{display:none;} .menu-btn{display:block;}
    .foot-in{grid-template-columns:1fr;}
  }
  @media(max-width:520px){
    .svc-grid,.why-grid,.work-grid,.reviews,.proc-grid{grid-template-columns:1fr;}
    .hero h1{font-size:30px;}
  }
</style>
</head>
<body>

  <header class="nav"><div class="wrap nav-in">
    <div class="brand"><span class="logo">{$initial}</span><span>{$name}<small>{$category}</small></span></div>
    <nav class="nav-links">
      <a href="#home">Home</a><a href="#about">About</a><a href="#services">Services</a>
      <a href="#work">Our Work</a><a href="#contact">Contact</a>
    </nav>
    <a class="btn btn-grad" href="#lead">Get a Free Audit</a>
    <button class="menu-btn" onclick="document.querySelector('.nav-links').style.display='flex'">☰</button>
  </div></header>

  <section class="hero" id="home"><div class="wrap hero-in">
    <div>
      {$this->heroBadge($verified)}
      <h1>{$this->heroHeadline($tagline, $category, $name)}</h1>
      <p class="sub">{$this->heroSub($about)}</p>
      {$this->heroRating($rating, $reviewCount)}
      <div class="hero-cta">
        <a class="btn btn-light" href="#lead">🚀 Get a Free Consultation</a>
        {$this->waButton($waHref, 'btn-wa', '💬 WhatsApp Us')}
      </div>
    </div>
    <div class="hero-art">
      <div class="hero-ava">{$initial}</div>
      {$this->heroStatCards($rating, $reviewCount, $verified)}
    </div>
  </div></section>

  <div class="wrap"><div class="trust">{$this->trustItems($rating, $reviewCount, $verified, $city, $category)}</div></div>

  <section id="about"><div class="wrap">
    <div class="grid about-grid">
      <div class="about-img">📈<br>{$name}</div>
      <div class="about-body">
        <div class="sec-title left">About Us</div>
        <h2 class="left">Who We Are</h2>
        {$this->aboutParas($about, $name, $category, $city)}
        <div class="checks">{$this->aboutChecks($services)}</div>
      </div>
    </div>
  </div></section>

  {$this->servicesSection($services, $category)}

  <section style="background:var(--grad-soft)"><div class="wrap">
    <div class="sec-title">Why Choose Us</div>
    <h2>Why Customers Trust {$name}</h2>
    <div class="grid why-grid">{$this->whyItems($rating, $reviewCount, $verified)}</div>
  </div></section>

  {$this->workSection($d['photos'] ?? [], $name)}

  <section><div class="wrap">
    <div class="sec-title">Our Process</div>
    <h2>How We Work</h2>
    <p class="lead">A simple, transparent and result-driven approach.</p>
    <div class="grid proc-grid">{$this->processSteps()}</div>
  </div></section>

  {$this->testimonialsSection($d['reviews'] ?? [])}

  <section class="lead-sec" id="lead"><div class="wrap">
    <div class="lead-box">
      <div>
        <div class="sec-title" style="color:#d9d2ff;text-align:left">Get Started</div>
        <h2>Ready to Grow Your Business?</h2>
        <p style="opacity:.92;max-width:420px">Get a free audit and a custom plan for {$name}. Fill the form and our team will reach out.</p>
      </div>
      <div class="lead-form">
        <form id="leadForm" onsubmit="return submitLead(event)">
          <div class="fld"><label>Your Name</label><input name="name" required placeholder="Full name"></div>
          <div class="fld"><label>Phone Number</label><input name="phone" required placeholder="Mobile number"></div>
          <div class="fld"><label>Email (optional)</label><input name="email" type="email" placeholder="you@email.com"></div>
          <div class="fld"><label>What do you need?</label><textarea name="service" rows="2" placeholder="Service you're interested in"></textarea></div>
          <button class="btn btn-grad" type="submit" style="width:100%;justify-content:center" id="leadBtn">Get a Free Audit →</button>
          <div class="lead-note" style="color:var(--muted)">We'll never share your details.</div>
        </form>
        <div class="lead-ok" id="leadOk">✓ Thank you! {$name} will contact you shortly.</div>
      </div>
    </div>
  </div></section>

  <section style="background:var(--bg)"><div class="wrap">
    <div class="sec-title">FAQs</div>
    <h2>Frequently Asked Questions</h2>
    <div class="faq">{$this->faqItems($name, $category, $services, $address, $hours, $phone)}</div>
  </div></section>

  <section id="contact"><div class="wrap">
    <div class="sec-title">Contact Us</div>
    <h2>Get in Touch</h2>
    <div class="grid contact-grid">
      <div class="contact-card">{$this->contactRows($address, $phone, $waHref, $mapsUrl, $hours)}</div>
      {$this->mapCard($mapEmbed)}
    </div>
  </div></section>

  <footer>
    <div class="foot-in">
      <div>
        <div class="foot-brand">{$name}</div>
        <div style="max-width:300px">{$this->footAbout($category, $city)}</div>
      </div>
      <div>
        <div class="foot-h">Quick Links</div>
        <a href="#home">Home</a><a href="#about">About</a><a href="#services">Services</a><a href="#contact">Contact</a>
      </div>
      <div>
        <div class="foot-h">Get in Touch</div>
        {$this->footContact($address, $phone)}
      </div>
    </div>
    <div class="foot-bottom">© {$this->year()} {$name}. All rights reserved. · Powered by <a href="https://eydia.in" target="_blank" rel="noopener">Eydia.ai</a></div>
  </footer>

  <div class="float">
    {$this->waButton($waHref, 'fwa', '💬', true)}
    {$this->floatCall($telHref)}
  </div>

<script>
var LEAD_URL = "{$leadUrl}";
function submitLead(ev){
  ev.preventDefault();
  var f = document.getElementById('leadForm');
  var btn = document.getElementById('leadBtn');
  var data = {
    name: f.name.value.trim(),
    phone: f.phone.value.trim(),
    email: f.email.value.trim(),
    service: f.service.value.trim()
  };
  if(!data.name || !data.phone){ return false; }
  btn.disabled = true; btn.textContent = 'Sending…';
  fetch(LEAD_URL, {
    method:'POST',
    headers:{'Content-Type':'application/json','Accept':'application/json'},
    body: JSON.stringify(data)
  }).then(function(r){ return r.json().catch(function(){return {};}); })
    .then(function(){
      f.style.display='none';
      document.getElementById('leadOk').style.display='block';
    })
    .catch(function(){
      btn.disabled=false; btn.textContent='Get a Free Audit →';
      alert('Could not send right now. Please call or WhatsApp us.');
    });
  return false;
}
document.querySelectorAll('.faq-item').forEach(function(it){
  it.querySelector('.faq-q').addEventListener('click', function(){ it.classList.toggle('open'); });
});
</script>
</body>
</html>
HTML;
    }

    // ── Section builders ──────────────────────────────────────────────────────

    private function heroBadge(bool $verified): string
    {
        return $verified ? '<span class="badge">✔ Verified on Google</span>' : '<span class="badge">⭐ Trusted locally</span>';
    }

    private function heroHeadline(string $tagline, string $category, string $name): string
    {
        if ($tagline !== '') {
            return $tagline;
        }
        $what = $category !== '' ? $category : 'Your Business';

        return 'Grow Your ' . $what . ' with ' . $name;
    }

    private function heroSub(string $about): string
    {
        $about = trim(strip_tags($about));
        if ($about === '') {
            return $this->e('We help you get more customers, leads and visibility. Get in touch today.');
        }

        return $this->e(mb_substr($about, 0, 170) . (mb_strlen($about) > 170 ? '…' : ''));
    }

    private function heroRating(float $rating, int $count): string
    {
        if ($rating <= 0) {
            return '';
        }

        return '<div class="hero-rating"><span class="stars">' . $this->stars($rating) . '</span> '
            . $this->ratingText($rating, $count) . '</div>';
    }

    private function heroStatCards(float $rating, int $count, bool $verified): string
    {
        $html = '';
        if ($rating > 0) {
            $html .= '<div class="hero-card" style="top:8px;left:0"><small>Google Rating</small>' . number_format($rating, 1) . ' ★</div>';
            $html .= '<div class="hero-card" style="bottom:12px;right:0"><small>Reviews</small>' . number_format($count) . '+ happy</div>';
        } elseif ($verified) {
            $html .= '<div class="hero-card" style="bottom:12px;right:0"><small>Status</small>✔ Verified</div>';
        }

        return $html;
    }

    private function trustItems(float $rating, int $count, bool $verified, string $city, string $category): string
    {
        $items = [];
        $items[] = ['b' => ($rating > 0 ? number_format($rating, 1) . '★' : '★★★★★'), 's' => 'Google Rating'];
        $items[] = ['b' => ($count > 0 ? number_format($count) . '+' : 'Trusted'), 's' => 'Google Reviews'];
        $items[] = ['b' => ($verified ? '✔' : '👍'), 's' => ($verified ? 'Google Verified' : 'Customer First')];
        $items[] = ['b' => '⚡', 's' => ($city !== '' ? 'Serving ' . $this->e($city) : ($category !== '' ? $category : 'Fast Response'))];

        $html = '';
        foreach ($items as $it) {
            $html .= '<div class="ti"><b>' . $it['b'] . '</b><span>' . $it['s'] . '</span></div>';
        }

        return $html;
    }

    private function aboutParas(string $about, string $name, string $category, string $city): string
    {
        $about = trim($about);
        if ($about === '') {
            $where = $city !== '' ? ' in ' . $this->e($city) : '';
            $what = $category !== '' ? $category : 'quality services';
            $about = "At {$name}, we provide {$what}{$where}. We focus on real results, honest service and happy customers.";

            return '<p>' . $about . '</p>';
        }

        $paras = preg_split('/\n{2,}/', $about) ?: [$about];
        $html = '';
        foreach (array_slice($paras, 0, 3) as $p) {
            $p = trim($p);
            if ($p !== '') {
                $html .= '<p>' . $this->e($p) . '</p>';
            }
        }

        return $html;
    }

    /** @param array<int,string> $services */
    private function aboutChecks(array $services): string
    {
        $items = array_slice($services, 0, 3);
        if (count($items) < 3) {
            $items = array_merge($items, ['Experienced & professional', 'Transparent & honest', 'Result-oriented approach']);
            $items = array_slice($items, 0, 3);
        }
        $html = '';
        foreach ($items as $it) {
            $html .= '<div class="check"><span class="ic">✔</span>' . $this->e($it) . '</div>';
        }

        return $html;
    }

    /** @param array<int,string> $services */
    private function servicesSection(array $services, string $category): string
    {
        if ($services === []) {
            return '';
        }
        $cards = '';
        foreach (array_slice($services, 0, 9) as $i => $svc) {
            $icon = self::SERVICE_ICONS[$i % count(self::SERVICE_ICONS)];
            $cards .= '<div class="svc"><div class="ic">' . $icon . '</div><b>' . $this->e($svc)
                . '</b><span>Professional ' . $this->e($svc) . ' tailored to your needs.</span></div>';
        }
        $sub = $category !== '' ? ('End-to-end ' . $category . ' solutions to grow your business.') : 'Everything you need, under one roof.';

        return '<section id="services"><div class="wrap"><div class="sec-title">Our Services</div>'
            . '<h2>What We Offer</h2><p class="lead">' . $sub . '</p>'
            . '<div class="grid svc-grid">' . $cards . '</div></div></section>';
    }

    private function whyItems(float $rating, int $count, bool $verified): string
    {
        $rev = $rating > 0 ? (number_format($rating, 1) . '★ from ' . number_format($count) . ' Google reviews') : 'Loved by our customers';
        $items = [
            ['🏅', 'Experienced Team', 'Skilled professionals who know the work inside out.'],
            ['🎯', 'Customer-First', 'Solutions tailored to exactly what you need.'],
            ['⭐', 'Proven Results', $rev],
            ['📞', 'Dedicated Support', 'Quick, reliable and friendly communication.'],
            ['🔒', 'Trusted & Transparent', 'Honest pricing and clear updates, always.'],
            ['🚀', 'Growth Focused', 'We help your business grow for the long term.'],
        ];
        $html = '';
        foreach ($items as [$ic, $t, $s]) {
            $html .= '<div class="why"><span class="ic">' . $ic . '</span><div><b>' . $t . '</b><span>' . $s . '</span></div></div>';
        }

        return $html;
    }

    /** @param array<int,string> $photos */
    private function workSection(array $photos, string $name): string
    {
        $photos = array_values(array_filter(array_map('strval', $photos)));
        if ($photos === []) {
            return '';
        }
        $cards = '';
        foreach (array_slice($photos, 0, 6) as $i => $url) {
            $cards .= '<div class="work"><img src="' . $this->e($url) . '" alt="" loading="lazy"><div class="wk-b"><b>Project '
                . ($i + 1) . '</b><span>Real work by ' . $name . '</span></div></div>';
        }

        return '<section id="work"><div class="wrap"><div class="sec-title">Our Work</div>'
            . '<h2>Real Results for Real Customers</h2><p class="lead">A glimpse of the work we are proud of.</p>'
            . '<div class="grid work-grid">' . $cards . '</div></div></section>';
    }

    private function processSteps(): string
    {
        $steps = [
            ['📋', 'Understand Your Needs'],
            ['🧩', 'Build a Custom Plan'],
            ['🚀', 'Execute & Deliver'],
            ['📈', 'Track & Grow'],
        ];
        $html = '';
        foreach ($steps as $i => [$ic, $t]) {
            $html .= '<div class="proc"><div class="n">' . $ic . '</div><b>' . ($i + 1) . '. ' . $t . '</b></div>';
        }

        return $html;
    }

    /** @param array<int,array> $reviews */
    private function testimonialsSection(array $reviews): string
    {
        $reviews = array_values(array_filter($reviews, fn ($r) => is_array($r) && trim((string) ($r['comment'] ?? '')) !== ''));
        if ($reviews === []) {
            return '';
        }
        $cards = '';
        foreach (array_slice($reviews, 0, 6) as $r) {
            $av = mb_strtoupper(mb_substr((string) ($r['author'] ?? '?'), 0, 1));
            $cards .= '<div class="rev"><div class="rev-top"><div class="rev-av">' . $this->e($av) . '</div><div><b>'
                . $this->e((string) ($r['author'] ?? 'Customer')) . '</b><div class="rev-stars">'
                . $this->stars((float) ($r['rating'] ?? 5)) . '</div></div></div><p>' . $this->e((string) ($r['comment'] ?? '')) . '</p></div>';
        }

        return '<section style="background:var(--grad-soft)"><div class="wrap"><div class="sec-title">Testimonials</div>'
            . '<h2>What Our Customers Say</h2><div class="grid reviews">' . $cards . '</div></div></section>';
    }

    /**
     * @param array<int,string> $services
     * @param array<int,string> $hours
     */
    private function faqItems(string $name, string $category, array $services, string $address, array $hours, string $phone): string
    {
        $svcAns = $services !== []
            ? ('We offer ' . $this->e(implode(', ', array_slice($services, 0, 6))) . '.')
            : ('We offer a full range of ' . ($category !== '' ? $category : 'professional') . ' services.');
        $contactAns = $phone !== '' ? ('Call us at ' . $this->e($phone) . ', use the WhatsApp button, or fill the enquiry form above.') : 'Use the WhatsApp button or fill the enquiry form above.';
        $locAns = $address !== '' ? ('We are located at ' . $address . '.') : 'Contact us to know how we can serve your area.';
        $hoursAns = $hours !== [] ? ('Our hours: ' . $this->e(implode(' · ', array_slice($hours, 0, 7))) . '.') : 'Contact us for our current opening hours.';

        $faqs = [
            ['What services does ' . $name . ' offer?', $svcAns],
            ['How can I contact ' . $name . '?', $contactAns],
            ['Where are you located?', $locAns],
            ['What are your opening hours?', $hoursAns],
        ];
        $html = '';
        foreach ($faqs as [$q, $a]) {
            $html .= '<div class="faq-item"><button class="faq-q" type="button">' . $q
                . '<span class="pm">+</span></button><div class="faq-a"><div>' . $a . '</div></div></div>';
        }

        return $html;
    }

    /** @param array<int,string> $hours */
    private function contactRows(string $address, string $phone, string $waHref, string $mapsUrl, array $hours): string
    {
        $rows = '';
        if ($address !== '') {
            $rows .= '<div class="contact-row"><span class="ic">📍</span><div>' . $address
                . '<br><a href="' . $mapsUrl . '" target="_blank" rel="noopener">Get directions</a></div></div>';
        }
        if ($phone !== '') {
            $rows .= '<div class="contact-row"><span class="ic">📞</span><a href="' . $this->telHref($phone) . '">' . $this->e($phone) . '</a></div>';
        }
        if ($waHref !== '') {
            $rows .= '<div class="contact-row"><span class="ic">💬</span><a href="' . $waHref . '" target="_blank" rel="noopener">Chat on WhatsApp</a></div>';
        }
        if ($hours !== []) {
            $items = '';
            foreach (array_slice($hours, 0, 7) as $h) {
                $parts = explode(':', (string) $h, 2);
                $day = $this->e(trim($parts[0]));
                $time = $this->e(trim($parts[1] ?? ''));
                $items .= '<li><span>' . $day . '</span><span>' . $time . '</span></li>';
            }
            $rows .= '<div class="contact-row"><span class="ic">🕑</span><div style="flex:1"><b style="font-size:13.5px">Opening hours</b><ul class="hours-list">' . $items . '</ul></div></div>';
        }

        return $rows ?: '<div class="contact-row"><span class="ic">📞</span><span>Contact us through the form above.</span></div>';
    }

    private function mapCard(string $mapEmbed): string
    {
        if ($mapEmbed === '') {
            return '<div class="contact-card" style="display:grid;place-items:center;color:var(--muted)">Map unavailable</div>';
        }

        return '<iframe class="map-embed" src="' . $mapEmbed . '" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Map"></iframe>';
    }

    private function footAbout(string $category, string $city): string
    {
        $what = $category !== '' ? $category : 'professional services';
        $where = $city !== '' ? ' in ' . $this->e($city) : '';

        return 'Trusted ' . $what . $where . '. Quality service, happy customers and real results.';
    }

    private function footContact(string $address, string $phone): string
    {
        $html = '';
        if ($phone !== '') {
            $html .= '<a href="' . $this->telHref($phone) . '">📞 ' . $this->e($phone) . '</a>';
        }
        if ($address !== '') {
            $html .= '<a style="cursor:default">📍 ' . $address . '</a>';
        }

        return $html ?: '<a style="cursor:default">Contact us through the website.</a>';
    }

    private function waButton(string $waHref, string $cls, string $label, bool $iconOnly = false): string
    {
        if ($waHref === '') {
            return '';
        }
        if ($iconOnly) {
            return '<a class="' . $cls . '" href="' . $waHref . '" target="_blank" rel="noopener" aria-label="WhatsApp">' . $label . '</a>';
        }

        return '<a class="btn ' . $cls . '" href="' . $waHref . '" target="_blank" rel="noopener">' . $label . '</a>';
    }

    private function floatCall(string $telHref): string
    {
        if ($telHref === '#') {
            return '';
        }

        return '<a class="fcall" href="' . $telHref . '" aria-label="Call now">📞</a>';
    }

    // ── Small utilities ───────────────────────────────────────────────────────

    private function cityFromAddress(string $address): string
    {
        $parts = array_values(array_filter(array_map('trim', explode(',', $address))));
        if (count($parts) < 2) {
            return '';
        }
        // Second-to-last part is usually the city (…, City, State PIN).
        $city = $parts[max(0, count($parts) - 2)];
        // Strip trailing PIN/state noise.
        $city = trim(preg_replace('/\s*\d{5,6}.*$/', '', $city));

        return $city;
    }

    private function ratingText(float $rating, int $count): string
    {
        return $rating > 0
            ? $this->e(number_format($rating, 1)) . ' · ' . $this->e(number_format($count)) . ' Google reviews'
            : 'New on Google';
    }

    private function stars(float $rating): string
    {
        $full = (int) round($rating);
        $full = max(0, min(5, $full));

        return str_repeat('★', $full) . str_repeat('☆', 5 - $full);
    }

    private function telHref(string $phone): string
    {
        $clean = preg_replace('/[^0-9+]/', '', $phone);

        return $clean ? 'tel:' . $this->e($clean) : '#';
    }

    private function year(): string
    {
        return (string) date('Y');
    }

    private function e(string $v): string
    {
        return htmlspecialchars($v, ENT_QUOTES, 'UTF-8');
    }
}

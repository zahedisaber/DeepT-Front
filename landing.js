(() => {
    const landing = document.getElementById('landingPage');
    const menuButton = landing.querySelector('.menu-toggle');
    const menu = landing.querySelector('.site-links');

    function setMenu(open) {
        menuButton.setAttribute('aria-expanded', String(open));
        menu.classList.toggle('expanded', open);
    }

    menuButton.addEventListener('click', () => setMenu(!menu.classList.contains('expanded')));
    document.addEventListener('click', event => {
        if (!menuButton.contains(event.target)) setMenu(false);
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.classList.contains('expanded')) {
            setMenu(false);
            menuButton.focus();
        }
    });

    const examples = [
        {
            title: ['شناسنامه', 'Birth Certificate'],
            rows: [
                ['نام', 'رها', 'First name', 'Raha'],
                ['نام خانوادگی', 'مهرآیین', 'Surname', 'Mehrayin'],
                ['محل تولد', 'شیراز', 'Place of birth', 'Shiraz'],
                ['تاریخ تولد', '۱۳۷۸/۰۱/۰۱', 'Date of birth', 'March 21, 1999']
            ]
        },
        {
            title: ['ریزنمرات دانشگاهی', 'Academic Transcript'],
            rows: [
                ['نام درس', 'ریاضیات عمومی', 'Course', 'General Mathematics'],
                ['نوع درس', 'پایه', 'Course type', 'Basic'],
                ['تعداد واحد', '۳', 'Credits', '3'],
                ['نمره', '۱۸٫۵ از ۲۰', 'Grade', '18.5 out of 20']
            ]
        },
        {
            title: ['سند مالکیت', 'Title Deed'],
            rows: [
                ['نوع ملک', 'آپارتمان', 'Property type', 'Apartment'],
                ['کاربری', 'مسکونی', 'Use', 'Residential'],
                ['مساحت', '۸۵ متر مربع', 'Area', '85 square meters'],
                ['طبقه', 'سوم', 'Floor', 'Third']
            ]
        }
    ];
    const tabs = landing.querySelectorAll('.sample-options button');
    const headings = landing.querySelectorAll('.translation-title strong');
    const rows = landing.querySelector('.sample-rows');
    function showExample(index) {
        const example = examples[index];
        tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
        headings.forEach((heading, i) => heading.textContent = example.title[i]);
        rows.replaceChildren();
        for (const [label, value, translation, result] of example.rows) {
            const row = document.createElement('div');
            row.className = 'sample-row';
            row.innerHTML = '<div><span></span><bdi></bdi></div><div dir="ltr" lang="en"><span></span><bdi></bdi></div>';
            const fields = [label, value, translation, result];
            row.querySelectorAll('span, bdi').forEach((field, i) => field.textContent = fields[i]);
            rows.append(row);
        }
    }
    tabs.forEach((tab, index) => tab.addEventListener('click', () => showExample(index)));
    showExample(0);

    // Draw the two bundles of light once at display resolution. Only the
    // enclosing layer moves, so the homepage needs no animation loop.
    const canvas = landing.querySelector('.light-field canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    function drawRibbons() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        const scale = Math.min(devicePixelRatio, 2);
        canvas.width = width * scale;
        canvas.height = height * scale;
        context.scale(scale, scale);
        context.globalCompositeOperation = 'lighter';
        const middle = width / 2;
        const narrow = width < 650;
        const margin = narrow ? 45 : 62;
        let seed = 231;
        function random() {
            seed = seed * 16807 % 2147483647;
            return seed / 2147483647;
        }

        for (const side of [-1, 1]) {
            context.save();
            context.translate(middle, height / 2);
            context.scale(side, 1);
            const length = middle - margin;
            const color = side === 1 ? '94, 173, 255' : '64, 216, 255';
            const violet = side === 1 ? '163, 94, 255' : '71, 100, 255';
            const stroke = context.createLinearGradient(margin, 0, middle, 0);
            stroke.addColorStop(0, 'transparent');
            stroke.addColorStop(.13, 'rgb(' + color + ')');
            stroke.addColorStop(.48, 'rgb(' + violet + ')');
            stroke.addColorStop(.78, 'rgb(' + color + ')');
            stroke.addColorStop(1, 'rgb(' + violet + ')');

            // A twisted sheet of fine filaments, thinning as it reaches the mark.
            function point(t, strand, layer) {
                const wave = Math.sin(t * 6.4 + side * .6);
                const twist = Math.sin(t * 6.7 + strand * 1.6 + layer * 2.2);
                const y = (wave * .13 + twist * .2 + strand * .065) * height;
                return [margin + length * t, y * Math.pow(t, .65) * side];
            }
            for (let layer = 0; layer < 2; layer++) {
                for (let i = 0; i < 78; i++) {
                    const strand = i / 39 - 1;
                    context.beginPath();
                    for (let step = 0; step <= 180; step++) {
                        const [x, y] = point(step / 180, strand, layer);
                        context.lineTo(x, y);
                    }
                    context.strokeStyle = stroke;
                    context.lineWidth = i % 13 === 0 ? 1.1 : .65;
                    context.globalAlpha = (layer ? .16 : .35) * (.4 + random());
                    context.stroke();
                }
            }
            for (let i = 0; i < length * 3; i++) {
                const t = random();
                const [x, y] = point(t, random() * 2 - 1, i % 2);
                const offset = (random() - .5) * height * random() ** 2;
                context.fillStyle = stroke;
                context.globalAlpha = .16 + random() * .8;
                context.beginPath();
                context.arc(x, y + offset, .25 + random() ** 4 * 1.25, 0, Math.PI * 2);
                context.fill();
            }
            context.restore();
        }
    }
    new ResizeObserver(drawRibbons).observe(canvas);
})();

// Word lists for the synthetic months. Every name is invented.
// The two sets share nothing, so wording that was seen while building never appears in the test months.

export const DEV = {
  customers: [
    ['Bracken Dental Studio', 'Oona Achterberg'], ['Quillon Cycles', 'Teodor Vance'], ['Saffron Lane Bakery', 'Mirela Dobbs'],
    ['Wexcombe Architects', 'Casimir Holt'], ['Thistledown Florists', 'Petra Lindqvist'], ['Umberfield Brewing', 'Ansel Okoro'],
    ['Nettlewick School', 'Ingrid Sallow'], ['Parrish Yoga Rooms', 'Dimitri Farrow'], ['Coldharbour Gallery', 'Yusra Penhale'],
    ['Larkspur Vets', 'Bram Oyelaran'], ['Hollin Theatre Trust', 'Sunniva Marsh'], ['Greywater Kayaks', 'Leopold Tarn'],
  ],
  foreign: [['Pinecrest Outfitters', 'USD'], ['Marlowe & Finch Books', 'GBP']],
  suppliers: ['Vellumer Paper Mill', 'Inkwright Supplies', 'Castor Plate Service', 'Rundle Couriers', 'Osterley Vinyl', 'Tamsin Packaging'],
  jobs: ['Spring brochure', 'Window lettering', 'Loyalty cards', 'Shopfront sign', 'Event programme', 'Price lists', 'Appointment cards', 'Vehicle graphics', 'Wall calendar', 'Recipe booklet', 'Exhibition panels', 'Letterheads'],
  retainer: 'Print retainer',
  goods: ['300 gsm board, 40 reams', 'Black and cyan ink', 'Offset plates, set of 8', 'Local deliveries', 'Matt vinyl roll', 'Mailing boxes'],
  payer: {
    channel: ['SEPA CREDIT ', 'TRF ', ''],
    unknown: ['KESTREL HOLDINGS 4', 'JM CONSULT', 'DEPOSIT BRANCH 0212'],
  },
  memo: {
    ref: ['INV {n}', 'Invoice {n}', 'inv{n} thanks', 'Payment INV-{n}'],
    refs: ['INV {list}', 'Invoices {list}'],
    none: ['', 'thank you', 'print work', 'payment'],
    part: ['INV {n} part 1 of 2', 'deposit 50% invoice {n}'],
    partJob: ['first half of the {job}', 'deposit for {job}'],
    rest: ['INV {n} balance', 'remaining half INV {n}'],
    split: ['{a} on INV {n}, rest on INV {m}', '{a} toward invoice {n}, remainder to {m}'],
    month: ['{month} retainer', 'retainer for {month}'],
    job: ['for the {job}', '{job}, as agreed'],
    stated: ['INV {n} less {a} transfer cost', 'inv {n} minus bank charge {a}'],
    credit: ['INV {n} less your credit note', '{n} net of credit'],
    short: ['INV {n}', 'invoice {n}'],
  },
};

export const TEST = {
  customers: [
    ['Fennimore Opticians', 'Radka Thornbury'], ['Glasswing Ceramics', 'Emeka Stroud'], ['Pellow & Daughters Tailoring', 'Astrid Mbeki'],
    ['Rookhope Climbing Centre', 'Valentin Crewe'], ['Juniper Street Kitchen', 'Noor Haverstock'], ['Kittiwake Sailing Club', 'Osric Bellamy'],
    ['Ambleforth Physiotherapy', 'Zora Winslade'], ['Tillerman Joinery', 'Hedvig Asante'], ['Mossgate Museum', 'Florian Achebe'],
    ['Sorrel Hill Farm Shop', 'Beatrix Nakamura'], ['Dunmarrow Music Academy', 'Silvan Prideaux'], ['Eskdale Bicycle Works', 'Maren Kowal'],
    ['Violet Hour Teas', 'Caspian Rudd'], ['Harrowgate Language School', 'Thea Vasquez'],
  ],
  foreign: [['Cedarbrook Traders', 'USD'], ['Loxley Stationers', 'GBP']],
  suppliers: ['Brindle Paper Merchants', 'Chromaline Inks', 'Portway Plate Works', 'Swiftlet Deliveries', 'Garrick Film & Vinyl', 'Boxwell Cartons'],
  jobs: ['Autumn catalogue', 'Menu boards', 'Gift vouchers', 'Entrance banner', 'Concert posters', 'Swing tags', 'Tide tables', 'Trail maps', 'Enrolment forms', 'Jar labels', 'Donor plaque', 'Open day flyers'],
  retainer: 'Monthly design hours',
  goods: ['Uncoated stock, 25 packs', 'Pantone inks', 'Thermal plates, 10', 'Van deliveries', 'Clear laminate roll', 'Tube packaging'],
  payer: {
    channel: ['FPS ', 'BGC ', 'ONLINE TRANSFER '],
    unknown: ['ORRIN CAPITAL LTD', 'M PATTERSON', 'CASH IN 7781'],
  },
  memo: {
    ref: ['Inv no {n}', 'your invoice {n}', '#{n}', 'INV{n} / many thanks'],
    refs: ['inv {list}', 'your invoices {list}'],
    none: ['', 'with thanks', 'as discussed', 'printing'],
    part: ['1st instalment inv {n}', 'invoice {n}, paying half now'],
    partJob: ['advance on the {job}', 'half now for {job}'],
    rest: ['final payment inv {n}', 'invoice {n} second and last'],
    split: ['please put {a} to inv {n} and what is left to inv {m}', 'inv {n}: {a}. inv {m}: the rest'],
    month: ['design hours {month}', 'our {month} hours'],
    job: ['{job}', 'settling up for {job}'],
    stated: ['inv {n}, {a} charges deducted', 'inv {n} net of {a} fee'],
    credit: ['inv {n} after credit note', 'invoice {n} minus the credit'],
    short: ['inv {n}', 'your invoice {n}'],
  },
};

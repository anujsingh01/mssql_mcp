# Everything so far, explained simply

## The two PDFs
Think of a cake. "Power BI Dashboard - AI POC.pdf" is the recipe book: it lists the ingredients (tables), the cooking steps (cleaning rules) and the 53 things they measure (KPIs). "Sales Dashboards.pdf" is a set of photos of the finished cake: 18 screenshots of charts taken on 9 November 2026. We can see the photos and the recipe, but not their kitchen (Power BI). We only have the raw ingredients (the SQL database).

## Raw data
The raw data is like a giant box holding every bill the company's SAP system ever printed: 17 million lines. Not every bill is a real sale. Some are the company moving cookers from its own factory to its own warehouse. Some are credit notes. Some are free samples. So the raw box is honest but messy.

## Golden data
Golden data is the same box after someone sorts it with fixed rules. Their rules:
1. Throw away moves between the company's own buildings. This is the biggest one: about 70% of raw quantity.
2. Throw away credit notes coded ZCR3.
3. Count free gifts and samples as zero sold.
4. If one code is a set of 3 pieces, count it as 3.
5. For Indian sales, use the price before the special discount. For exports, use the price after it. Then subtract the volume discount.

## What I found when I checked the photos against the box
I rebuilt all 417 numbers in the 18 photos from the raw box using their rules. 377 matched. The other 40 differ only because, after the photos were taken, someone relabelled 5 products (gas hoses and a trolley moved from Traditional to Appliances) and moved 1 customer from Institution to Others. When I account for those, the numbers line up to the unit. So the cake was baked from the right ingredients with the recipe as written.

## What is wrong on the dashboard
The numbers are right, but four things are shown in a misleading way:
1. The big tables compare "this year so far" with "all of last year". That is like comparing 7 months of pocket money with 12 months and saying you got poorer. The top cards do it correctly.
2. One table puts a rupee target next to a quantity achievement.
3. Product targets are copied across categories that have nothing to do with each other, giving silly results like 1412% achievement.
4. The same customer appears twice under two spellings, so big customers look smaller.

## Rules I question
Dropping ZCR3 credit notes probably makes sales look 106 million rupees too high this year. Using the pre-discount price for Indian sales adds about 132 million. Neither is written down as a decision. Someone in sales or finance should confirm both.

## The 53 KPIs, in six families
1. Quantity (21): how many pieces were sold. Variants include sold, free, with and without set conversion, this year, last year, yesterday, last month.
2. Revenue (6): how much money came in, and money per piece.
3. Target (3): what the company hoped to sell.
4. Versus budget (8): actual against the yearly plan.
5. Versus last year (9): growth.
6. Versus target (6): achievement percentage.
All 53 are sales numbers. None belongs to finance, HR, stock or service.

## What I could not check
Targets and budgets come from Excel files on SharePoint, not from the database. The "QTD revenue" photo in the PDF is a copy of the MTD one.

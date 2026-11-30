import{D as u,H as p}from"./index-B3n7O3Xv.js";function $(e){const s=(e.items||[]).map((t,a)=>{var n,r,c,l,m;const i=t.selectedColor||((n=t.product)==null?void 0:n.selectedColor),o=i?` [🎨 Colour: ${i}]`:"";return`${a+1}. *${((r=t.product)==null?void 0:r.name)||"Product"}* (${((c=t.product)==null?void 0:c.brand)||"SmartRun"})${o} × ${t.quantity} ${((l=t.product)==null?void 0:l.unit)||"pc"} = ₹${((((m=t.product)==null?void 0:m.price)||0)*t.quantity).toLocaleString("en-IN")}`}).join(`
`);return`⚡ *NEW ORDER RECEIVED - SMARTRUN* ⚡

📦 *Order ID:* #${p(e.id)}
📅 *Time:* ${new Date(e.createdAt||Date.now()).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST

👤 *Customer:* ${e.customerName}
📱 *Mobile:* ${e.phone}
✉️ *Email:* ${e.customerEmail||"Not provided"}

📍 *DELIVERY ADDRESS:*
${e.address}
${e.landmark?`Landmark: ${e.landmark}
`:""}Area: ${e.area}, PIN: ${e.pincode}

🛒 *ITEMS & QUANTITIES:*
${s}

💰 *Items Total:* ₹${(e.itemTotal||0).toLocaleString("en-IN")}
🚚 *Delivery Fee:* ${(e.deliveryFee||0)===0?"FREE (Express 60-Min)":"₹"+e.deliveryFee}
${(e.discount||0)>0?`🎟️ *Discount:* -₹${e.discount}
`:""}💳 *GRAND TOTAL:* ₹${(e.totalAmount||0).toLocaleString("en-IN")}
💵 *Payment Mode:* ${e.paymentMethod==="cod"?"Cash on Delivery (COD)":"Online UPI / Card (PAID)"}

⚡ *Central Dispatch:* SmartRun materials pvt. ltd, Kheyadah Village, Bhagabanpur, Kolkata 700150`}function d(e,s="918777400280"){const t=s.replace(/\D/g,""),a=$(e);return`https://wa.me/${t}?text=${encodeURIComponent(a)}`}async function f(e,s){try{const t=await fetch(`${u}/api/notify-order`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({order:e,customerEmail:s||e.customerEmail})});if(!t.ok)throw new Error(`HTTP error ${t.status}`);const a=await t.json();return{success:!0,adminAlertSent:a.adminAlertSent??!0,customerInvoiceSent:a.customerInvoiceSent??!1,whatsappUrl:a.whatsappUrl||d(e),message:a.message||"Order notification dispatched!"}}catch(t){const a=t instanceof Error?t.message:"Network error";return console.warn("Could not dispatch backend order notification:",a),{success:!1,adminAlertSent:!1,customerInvoiceSent:!1,whatsappUrl:d(e),message:`Failed: ${a}`}}}async function h(e,s,t=!1){const a=s||e.customerEmail||e.customer_email||e.recipient_email;if(!a||!a.includes("@")||a.includes("@girirajpower.internal"))return{success:!1,message:"No valid customer email address available on this order."};const o=`smartrun_delivery_email_sent_${e.id||e.order_id||e.orderId}`;if(!t&&typeof window<"u")try{if(localStorage.getItem(o)==="true")return{success:!0,message:"Delivery email and Tax Invoice PDF already sent to this customer."}}catch{}try{const n=await fetch(`${u}/api/send-email`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"order_delivered",to:a,customerName:e.customerName||e.recipient_name||"Customer",order:e,force:t})}),r=await n.json();if(typeof window<"u"&&n.ok)try{localStorage.setItem(o,"true")}catch{}return r}catch(n){const r=n instanceof Error?n.message:"Network error";return console.error("Failed to send order delivered email:",n),{success:!1,message:`Failed to send delivery email: ${r}`,error:r}}}export{f as n,h as s};

export function venueLinks({venue,address}) {
  // Pinned for this address only. Never reuse this location after a venue change.
  const qqq = Object.freeze({
    name:'QQQ ST. Park', address:'2 Peel St, Collingwood VIC 3066',
    latitude:-37.804854, longitude:144.983709, place:'ChIJ0QYtt9xD1moRxYspVJFm9GY'
  });
  const url=(base,fields)=>base+'?'+new URLSearchParams(fields);
  const pinned=venue===qqq.name && address===qqq.address;
  const destination=address+', Australia';
  const google={api:'1',destination,travelmode:'transit'};
  const uber={action:'setPickup',pickup:'my_location'};
  if(pinned) {
    google.destination_place_id=qqq.place;
    uber['drop[0]']=JSON.stringify({
      latitude:qqq.latitude,longitude:qqq.longitude,addressLine1:venue,addressLine2:destination
    });
  }
  return {
    pinned,
    apple:url('https://maps.apple.com/',{daddr:destination,dirflg:'r'}),
    google:url('https://www.google.com/maps/dir/',google),
    uber:url('https://m.uber.com/looking',uber),
    didi:'https://global-rides-passenger.onelink.me/xNlo/globalhomepage'
  };
}

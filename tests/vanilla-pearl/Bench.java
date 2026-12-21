// The isolated Parity runner supplies a fresh world and unlimited server ticks.
// No schematic, user save or runtime class is modified on disk.
import com.google.gson.Gson;
import com.mojang.authlib.GameProfile;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.*;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.projectile.throwableitemprojectile.ThrownEnderpearl;
import net.minecraft.world.item.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.NOTE;

class Experiment implements AutoCloseable {
  record Cell(int[] pos,String spec) {}
  record Plan(int n,Cell[] cells,boolean trace) {}
  final ServerLevel w;
  final Set<ChunkPos> chunks=new LinkedHashSet<>();
  final Map<BlockPos,BlockState> initial=new LinkedHashMap<>();
  final PrintWriter out;
  final List<PrimedTnt> charges=new ArrayList<>();
  PrintWriter trace;
  final Random random=new Random(0);
  final BlockPos trigger=new BlockPos(34,131,36);
  int warm,round,count,delay,age=-1;
  long start,tickStart,burst;
  Entity pearl;
  double vx,vy,vz;

  Experiment(ServerLevel world,String[] args)throws IOException{
    w=world;
    out=new PrintWriter("perf.tsv");
    try {
      setup(new Gson().fromJson(Files.readString(Path.of("plan.json")),Plan.class));
    } catch(Exception e){ throw new IOException(e); }
  }
  void setup(Plan plan)throws Exception{
    if(plan.trace)trace=new PrintWriter("trajectories.tsv");
    for(int x=0;x<5;x++)for(int z=0;z<6;z++)chunks.add(new ChunkPos(x,z));
    if(plan.n==14)for(int x=-387;x<35;x++)
      chunks.add(new ChunkPos(x>>4,(int)Math.floor(40+(x-35)*3./7)>>4));
    for(var c:chunks){w.setChunkForced(c.x(),c.z(),true);w.getChunk(c.x(),c.z());}
    var registry=w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var parsed=new HashMap<String,BlockState>();
    for(var cell:plan.cells){
      var state=parsed.get(cell.spec);
      if(state==null){
        state=BlockStateParser.parseForBlock(registry,cell.spec,false).blockState();
        parsed.put(cell.spec,state);
      }
      var p=cell.pos;
      initial.put(new BlockPos(p[0],p[1]+128,p[2]),state);
    }
    // Control only the initial TNT kick. All subsequent physics, including
    // changing the velocity of later TNT, is performed by the vanilla server.
    var field=ServerLevel.class.getDeclaredField("entityManager");
    field.setAccessible(true);
    var manager=field.get(w);
    var hook=manager.getClass().getDeclaredField("callbacks");
    hook.setAccessible(true);
    var original=hook.get(manager);
    hook.set(manager,java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
      new Class<?>[]{hook.getType()},(proxy,m,arguments)->{
        if(m.getName().equals("onCreated") && arguments[0] instanceof PrimedTnt t){
          double a=random.nextDouble()*(float)(Math.PI*2);
          t.setDeltaMovement(-0.02*Math.sin(a),0.2f,-0.02*Math.cos(a));
          if(trace!=null)charges.add(t);
          count++;
        }
        return m.invoke(original,arguments);
      }));
  }
  void place(BlockPos pos,BlockState value){
    w.setBlock(pos,value,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
  }
  void reset(){
    if(pearl!=null)pearl.discard();
    if(round>0)for(int y=128;y<=227;y++)for(int z=0;z<=83;z++)for(int x=0;x<=75;x++){
      var p=new BlockPos(x,y,z);
      if(!w.getBlockState(p).isAir()&&!initial.containsKey(p))place(p,Blocks.AIR.defaultBlockState());
    }
    initial.forEach(this::place);
    count=0;
    random.setSeed(0);
  }
  void shoot(){
    var pl=new ServerPlayer(w.getServer(),w,new GameProfile(new UUID(123,456),"LensTest"),ClientInformation.createDefault());
    pl.setPos(36-pl.getBbWidth()/2.0,132,40-pl.getBbWidth()/2.0);
    pl.setDeltaMovement(0,0,0);
    pl.setXRot(-90);pl.setYRot(0);
    if(!w.noCollision(pl))throw new IllegalStateException("obstructed player");
    var shot=new ThrownEnderpearl(w,pl,new ItemStack(Items.ENDER_PEARL));
    shot.getRandom().setSeed(0);
    shot.shootFromRotation(pl,-90,0,0,1.5f,1);
    pearl=EntityTypes.ENDER_PEARL.create(w,EntitySpawnReason.TRIGGERED);
    pearl.setPos(shot.position());
    pearl.setDeltaMovement(shot.getDeltaMovement());
    if(!w.addFreshEntity(pearl))throw new IllegalStateException();
  }
  void beforeTick(){
    if(age<0){
      if(++warm>20000)throw new IllegalStateException("chunks");
      if(warm<40||chunks.stream().anyMatch(c->!w.areEntitiesActuallyLoadedAndTicking(c)))return;
      if(delay++==0){reset();return;}
      if(delay<61)return;
      age=0;
      start=System.nanoTime();
      w.setBlockAndUpdate(trigger,w.getBlockState(trigger).cycle(NOTE));
    }else if(age==30)shoot();
    tickStart=System.nanoTime();
  }
  void record(Entity b,int fuse){
    var v=b.getDeltaMovement();
    trace.println(age+" "+fuse+" "+b.getX()+" "+(b.getY()-128)+" "+b.getZ()+" "+v.x+" "+v.y+" "+v.z);
  }
  boolean step(){
    if(age<0)return false;
    ++age;
    if(trace!=null){
      if(pearl!=null&&!pearl.isRemoved())record(pearl,-1);
      for(var t:charges)if(!t.isRemoved())record(t,t.getFuse());
    }
    if(age==113){
      burst=System.nanoTime()-tickStart;
      var v=pearl.getDeltaMovement();
      vx=v.x;vy=v.y;vz=v.z;
    }
    if(age<180)return false;
    long elapsed=System.nanoTime()-start;
    out.println(elapsed+" "+burst+" "+count+" "+pearl.getX()+" "+(pearl.getY()-128)+" "+pearl.getZ()+" "+pearl.isRemoved()+" "+vx+" "+vy+" "+vz);
    out.flush();
    age=-1;
    delay=0;
    return trace!=null || ++round>=16;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){out.close();if(trace!=null)trace.close();}
}
